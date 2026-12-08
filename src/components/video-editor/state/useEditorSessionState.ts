import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OPEN_EDITOR_SECTION_EVENT } from "@/lib/announcementActions";
import { DEFAULT_EDITOR_EFFECT_SECTION, migrateEditorEffectSection } from "@/lib/editorSections";
import { EditorIds } from "@/lib/scene/editorIds";
import type { CropRegion } from "@/lib/scene/model/framing";
import type { SessionPresentation } from "../../../../shared/ipc/types";
import type { EditorEffectSection } from "../../../lib/editorSections";
import type { EditorPreferences } from "../presets/editorPreferences";
import type { TimelineEditorHandle } from "../timeline/TimelineEditor";
import { editorPlayheadStore } from "../videoPlayback/playheadStore";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";
import { DialogRequest, PromptRequest } from "./dialogRequest";
import { EditorUndoHistory } from "./editorUndoHistory";
import { FreshRecordingAutoCaptions } from "./freshRecordingAutoCaptions";
import { FreshRecordingAutoZoom } from "./freshRecordingAutoZoom";

type WhisperModelDownloadStatus = "idle" | "downloading" | "downloaded" | "error";

/** The whisper model paths and download state (the Captions tab and the caption generator). */
function useWhisperState(initialPreferences: EditorPreferences) {
	const [whisperExecutablePath, setWhisperExecutablePath] = useState<string | null>(
		initialPreferences.whisperExecutablePath,
	);
	const [whisperModelPath, setWhisperModelPath] = useState<string | null>(
		initialPreferences.whisperModelPath,
	);
	const [downloadedWhisperModelPath, setDownloadedWhisperModelPath] = useState<string | null>(
		null,
	);
	const [whisperModelDownloadStatus, setWhisperModelDownloadStatus] =
		useState<WhisperModelDownloadStatus>(
			initialPreferences.whisperModelPath ? "downloaded" : "idle",
		);
	const [whisperModelDownloadProgress, setWhisperModelDownloadProgress] = useState(0);
	const [isGeneratingCaptions, setIsGeneratingCaptions] = useState(false);
	return useMemo(
		() => ({
			whisperExecutablePath,
			setWhisperExecutablePath,
			whisperModelPath,
			setWhisperModelPath,
			downloadedWhisperModelPath,
			setDownloadedWhisperModelPath,
			whisperModelDownloadStatus,
			setWhisperModelDownloadStatus,
			whisperModelDownloadProgress,
			setWhisperModelDownloadProgress,
			isGeneratingCaptions,
			setIsGeneratingCaptions,
		}),
		[
			whisperExecutablePath,
			whisperModelPath,
			downloadedWhisperModelPath,
			whisperModelDownloadStatus,
			whisperModelDownloadProgress,
			isGeneratingCaptions,
		],
	);
}

/**
 * Playback (whether the preview plays, its volume) and the preview element (the source length,
 * its version and readiness), each one object per change, and their setters (stable). The
 * committed playhead lives in `editorPlayheadStore` (its ~20 Hz updates re-render only its
 * subscribers).
 */
export function useEditorPlaybackState() {
	const [isPlaying, setIsPlaying] = useState(false);
	const [duration, setDuration] = useState(0);
	const [previewVolume, setPreviewVolume] = useState(1);
	const [previewVersion, setPreviewVersion] = useState(0);
	const [isPreviewReady, setIsPreviewReady] = useState(false);
	/** Reloads the preview (a new video element for the same source). Stable. */
	const remountPreview = useCallback(() => {
		setIsPreviewReady(false);
		setPreviewVersion((version) => version + 1);
	}, []);
	const playback = useMemo(() => ({ isPlaying, previewVolume }), [isPlaying, previewVolume]);
	const preview = useMemo(
		() => ({ duration, previewVersion, isPreviewReady }),
		[duration, previewVersion, isPreviewReady],
	);
	const actions = useMemo(
		() => ({
			setIsPlaying,
			setCurrentTime: editorPlayheadStore.setTime,
			setPreviewVolume,
			setDuration,
			setIsPreviewReady,
			remountPreview,
		}),
		[remountPreview],
	);
	return { playback, preview, actions };
}

/** Whether the preview plays and its volume, as `EditorPlaybackContext` holds them. */
export type EditorPlayback = ReturnType<typeof useEditorPlaybackState>["playback"];

/** The preview element's source length, version and readiness (`EditorPreviewContext`). */
export type EditorPreview = ReturnType<typeof useEditorPlaybackState>["preview"];

/** The playback and preview setters (stable; part of `EditorRefs`). */
export type EditorPlaybackActions = ReturnType<typeof useEditorPlaybackState>["actions"];

/**
 * The editor's stable bookkeeping: element refs, dialog requests, the id allocator, the fresh
 * recording auto zoom, the undo stack and the preferences the session started with. Created
 * once.
 */
function useStableRefs(initialPreferences: EditorPreferences) {
	const [ids] = useState(() => new EditorIds());
	const [freshZoom] = useState(() => new FreshRecordingAutoZoom());
	const [freshCaptions] = useState(() => new FreshRecordingAutoCaptions());
	const [history] = useState(() => new EditorUndoHistory());
	const videoPlaybackRef = useRef<VideoPlaybackRef>(null);
	const projectBrowserTriggerRef = useRef<HTMLButtonElement | null>(null);
	const projectBrowserFallbackTriggerRef = useRef<HTMLButtonElement | null>(null);
	const projectNameInputRef = useRef<HTMLInputElement | null>(null);
	const timelineRef = useRef<TimelineEditorHandle>(null);
	// The crop editor opens with the crop it restores on cancel.
	const [cropEditor] = useState(() => new DialogRequest<CropRegion>());
	const [nativeCaptureNotice] = useState(() => new DialogRequest());
	const [projectBrowser] = useState(() => new DialogRequest());
	// "Save project" opens with the suggested name and answers whether it saved.
	const [projectSaveDialog] = useState(() => new PromptRequest<string, boolean>(false));
	return useMemo(
		() => ({
			initialPreferences,
			ids,
			freshZoom,
			freshCaptions,
			history,
			cropEditor,
			nativeCaptureNotice,
			projectBrowser,
			projectSaveDialog,
			videoPlaybackRef,
			projectBrowserTriggerRef,
			projectBrowserFallbackTriggerRef,
			projectNameInputRef,
			timelineRef,
		}),
		[
			initialPreferences,
			ids,
			freshZoom,
			freshCaptions,
			history,
			cropEditor,
			nativeCaptureNotice,
			projectBrowser,
			projectSaveDialog,
		],
	);
}

/**
 * The editing session around the project: the recording session's presentation, the whisper
 * model, the open inspector section and the auto zoom request (one
 * object per change), and the stable refs next to them (`refs`, never a new object).
 */
export function useEditorSessionState(initialPreferences: EditorPreferences) {
	const [sessionShowCursorOverride, setSessionShowCursorOverride] = useState<boolean | null>(
		null,
	);
	const [sessionNativeCaptureUnavailable, setSessionNativeCaptureUnavailable] = useState(false);
	const whisper = useWhisperState(initialPreferences);
	const [activeEffectSection, setActiveEffectSection] = useState<EditorEffectSection>(
		DEFAULT_EDITOR_EFFECT_SECTION,
	);
	const [autoSuggestZoomsTrigger, setAutoSuggestZoomsTrigger] = useState(0);
	const refs = useStableRefs(initialPreferences);
	const { nativeCaptureNotice } = refs;

	useEffect(() => {
		const handleOpenEditorSection = (event: Event) => {
			const section = migrateEditorEffectSection((event as CustomEvent<unknown>).detail);
			if (section) setActiveEffectSection(section);
		};
		window.addEventListener(OPEN_EDITOR_SECTION_EVENT, handleOpenEditorSection);
		return () => window.removeEventListener(OPEN_EDITOR_SECTION_EVENT, handleOpenEditorSection);
	}, []);

	/** Shows a recording session as it asks (cursor overlay, native capture notice). Stable. */
	const applySessionPresentation = useCallback(
		(session: SessionPresentation | null | undefined) => {
			setSessionShowCursorOverride(session?.hideOverlayCursorByDefault ? false : null);
			setSessionNativeCaptureUnavailable(Boolean(session?.nativeCaptureUnavailable));
			if (session?.nativeCaptureUnavailable) nativeCaptureNotice.open(undefined);
			else nativeCaptureNotice.close();
		},
		[nativeCaptureNotice],
	);

	// One object per change, so a reader of the session context skips unrelated edits.
	const session = useMemo(
		() => ({
			sessionShowCursorOverride,
			setSessionShowCursorOverride,
			sessionNativeCaptureUnavailable,
			...whisper,
			activeEffectSection,
			setActiveEffectSection,
			autoSuggestZoomsTrigger,
			setAutoSuggestZoomsTrigger,
		}),
		[
			sessionShowCursorOverride,
			sessionNativeCaptureUnavailable,
			whisper,
			activeEffectSection,
			autoSuggestZoomsTrigger,
		],
	);
	return { session, refs, applySessionPresentation };
}

/** The session state as `EditorSessionContext` holds it (the hook's return is its definition). */
export type EditorSession = ReturnType<typeof useEditorSessionState>["session"];

/** The stable refs part of the session (see `EditorRefs` in `editorStore.tsx`). */
export type EditorSessionRefs = ReturnType<typeof useEditorSessionState>["refs"];
