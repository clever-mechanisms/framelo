import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import type { Translator } from "@/contexts/I18nContext";
import type { EditorIds } from "@/lib/scene/editorIds";
import type { SourceAudioTrackSettings } from "@/lib/scene/model/audioTypes";
import type { SourceRange } from "../clips/clipCut";
import { type FillerLanguage, resolveTranscriptFillerLanguage } from "../edits/fillerWords";
import {
	applySilenceRemoval,
	planSilenceRemoval,
	previewSilenceRemoval,
	resolveSilenceAudioSources,
	type SilenceRemovalOptions,
	type SilenceRemovalPreview,
} from "../edits/silenceRemoval";
import { flattenTranscriptWords, hasTimedTranscript } from "../edits/transcriptEdits";
import { loadEditorPreferences, saveEditorPreferences } from "../presets/editorPreferences";
import type { TimelineState } from "../state/useTimelineState";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";
import { commitClipCut, useClipCutTargets } from "./commitClipCut";

type SilenceAnalysisStatus = "idle" | "analyzing" | "ready" | "no-audio" | "error";

/** What the Audio tab's "Remove silences" group reads and calls. */
export interface SilenceRemovalController {
	status: SilenceAnalysisStatus;
	options: SilenceRemovalOptions;
	setOptions: (partial: Partial<SilenceRemovalOptions>) => void;
	preview: SilenceRemovalPreview;
	/** The captions carry word timing, so filler words can be found. */
	hasTranscript: boolean;
	/** Whose filler words are looked for (null: the transcript's language is unknown). */
	fillerLanguage: FillerLanguage | null;
	/** Filler words left in place because they overlap other speech. */
	skippedFillers: number;
	/** Detect the recording's silences (no-op while running or already done for this audio). */
	analyze: () => void;
	/** Cut everything the preview counts, as one undo step. */
	apply: () => void;
}

interface Params {
	timeline: TimelineState;
	ids: EditorIds;
	videoPlaybackRef: RefObject<VideoPlaybackRef | null>;
	currentSourcePath: string | null;
	/** Source length (s). */
	duration: number;
	audio: {
		sourceAudioFallbackStatus: "loading" | "ready" | "error";
		sourceAudioFallbackPaths: string[];
		sourceAudioFallbackStartDelayMsByPath: Record<string, number>;
	};
	trackSettings: SourceAudioTrackSettings;
	t: Translator;
}

interface Analysis {
	key: string;
	status: Exclude<SilenceAnalysisStatus, "idle">;
	silences: SourceRange[] | null;
}

/** Each threshold change runs ffmpeg over the whole recording, so wait for the slider to settle. */
const THRESHOLD_SETTLE_MS = 400;

/** One-click removal of silences and filler words (B6), on top of B5's clip cut. */
export function useSilenceRemoval({
	timeline,
	ids,
	videoPlaybackRef,
	currentSourcePath,
	duration,
	audio,
	trackSettings,
	t,
}: Params): SilenceRemovalController {
	const { clipRegions, zoomRegions, annotationRegions, audioRegions, autoCaptions } =
		timeline.edit;
	const cutTargets = useClipCutTargets(timeline);
	// Remembered across sessions with the other editor preferences.
	const [options, setOptions] = useState<SilenceRemovalOptions>(
		() => loadEditorPreferences().silenceRemoval,
	);
	useEffect(() => {
		saveEditorPreferences({ silenceRemoval: options });
	}, [options]);
	// The threshold detection runs at: follows the slider once it settles.
	const [thresholdDb, setThresholdDb] = useState(options.thresholdDb);
	useEffect(() => {
		if (options.thresholdDb === thresholdDb) return;
		const timer = window.setTimeout(
			() => setThresholdDb(options.thresholdDb),
			THRESHOLD_SETTLE_MS,
		);
		return () => window.clearTimeout(timer);
	}, [options.thresholdDb, thresholdDb]);
	const [analysis, setAnalysis] = useState<Analysis | null>(null);
	const durationMs = Number.isFinite(duration) && duration > 0 ? duration * 1000 : 0;

	const fallbackReady = audio.sourceAudioFallbackStatus !== "loading";
	const sources = useMemo(
		() =>
			resolveSilenceAudioSources({
				videoResource: currentSourcePath,
				fallbackPaths: audio.sourceAudioFallbackPaths,
				startDelayMsByPath: audio.sourceAudioFallbackStartDelayMsByPath,
				trackSettings,
			}),
		[
			currentSourcePath,
			audio.sourceAudioFallbackPaths,
			audio.sourceAudioFallbackStartDelayMsByPath,
			trackSettings,
		],
	);
	const key = JSON.stringify([sources, Math.round(durationMs), thresholdDb]);
	const current = analysis?.key === key ? analysis : null;
	// A threshold still settling counts as a new detection on its way.
	const status: SilenceAnalysisStatus =
		options.thresholdDb === thresholdDb ? (current?.status ?? "idle") : "analyzing";
	const silences = current?.status === "ready" ? current.silences : null;
	const latestKeyRef = useRef(key);
	latestKeyRef.current = key;

	const analyze = useCallback(() => {
		if (!fallbackReady || durationMs <= 0) return;
		if (analysis?.key === key && analysis.status !== "error") return;
		const detect = window.electronAPI?.detectRecordingSilences;
		if (!detect || sources.length === 0) {
			setAnalysis({ key, status: "no-audio", silences: null });
			return;
		}
		setAnalysis({ key, status: "analyzing", silences: null });
		void detect({ sources, videoDurationMs: durationMs, noiseDb: thresholdDb })
			.then((result) => {
				if (latestKeyRef.current !== key) return;
				if (result.success) {
					setAnalysis(
						result.hasAudio
							? { key, status: "ready", silences: result.silences }
							: { key, status: "no-audio", silences: null },
					);
					return;
				}
				console.warn("[remove-silences] Silence detection failed:", result.error);
				setAnalysis({ key, status: "error", silences: null });
			})
			.catch((error: unknown) => {
				console.warn("[remove-silences] Silence detection failed:", error);
				if (latestKeyRef.current === key) {
					setAnalysis({ key, status: "error", silences: null });
				}
			});
	}, [analysis, durationMs, fallbackReady, key, sources, thresholdDb]);

	const words = useMemo(() => flattenTranscriptWords(autoCaptions), [autoCaptions]);
	const hasTranscript = useMemo(() => hasTimedTranscript(autoCaptions), [autoCaptions]);
	const selectedCaptionLanguage = timeline.edit.autoCaptionSettings.language;
	const fillerLanguage = useMemo(
		() => resolveTranscriptFillerLanguage(autoCaptions, selectedCaptionLanguage),
		[autoCaptions, selectedCaptionLanguage],
	);
	const plan = useMemo(
		() =>
			planSilenceRemoval({ silences, words, durationMs, options, language: fillerLanguage }),
		[durationMs, fillerLanguage, options, silences, words],
	);
	const preview = useMemo(() => previewSilenceRemoval(plan, clipRegions), [clipRegions, plan]);

	const apply = useCallback(() => {
		const result = applySilenceRemoval(
			{ clipRegions, zoomRegions, annotationRegions, audioRegions, autoCaptions },
			plan,
			{ createId: () => ids.next("clip") },
		);
		if (result.status === "empty-timeline") {
			toast.error(
				t("editor.removeSilences.cutAllRefused", "Removing these would leave no video."),
			);
			return;
		}
		if (result.status !== "cut") return;
		videoPlaybackRef.current?.cancelCaptionEdit();
		commitClipCut(cutTargets, { clipRegions, autoCaptions }, result.state, result);
		toast.success(
			t("editor.removeSilences.done", "Cuts removed: {{count}} · {{seconds}} s shorter", {
				count: result.cutCount,
				seconds: (result.removedMs / 1000).toFixed(1),
			}),
		);
	}, [
		annotationRegions,
		audioRegions,
		autoCaptions,
		clipRegions,
		cutTargets,
		ids,
		plan,
		t,
		videoPlaybackRef,
		zoomRegions,
	]);

	const updateOptions = useCallback((partial: Partial<SilenceRemovalOptions>) => {
		setOptions((previous) => ({ ...previous, ...partial }));
	}, []);

	return useMemo(
		() => ({
			status,
			options,
			setOptions: updateOptions,
			preview,
			hasTranscript,
			fillerLanguage,
			skippedFillers: options.removeFillers ? plan.skippedFillers : 0,
			analyze,
			apply,
		}),
		[
			analyze,
			apply,
			fillerLanguage,
			hasTranscript,
			options,
			plan.skippedFillers,
			preview,
			status,
			updateOptions,
		],
	);
}
