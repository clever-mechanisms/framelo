import type { Span } from "dnd-timeline";
import { type Dispatch, type RefObject, type SetStateAction, useCallback, useMemo } from "react";
import type { UpdateEditTimeline } from "@/components/video-editor/state/useTimelineState";
import {
	type CaptionEditTarget,
	normalizeCaptionEditText,
	normalizeCaptionWords,
	updateCaptionCuesForEditedTarget,
} from "@/lib/scene/captions/captionEditing";
import type { CaptionCue } from "@/lib/scene/model/captions";
import { type ClipRegion, findClipAtTimelineTime } from "@/lib/scene/model/clips";
import type { EditorEffectSection } from "../../../lib/editorSections";
import {
	addCue,
	type CaptionRetimeSpan,
	createCaptionCue,
	deleteCue,
	mergeCues,
	retimeCue,
	splitCue,
} from "../captions/captionOps";
import { captionSpanToSource } from "../captions/captionTimeline";
import {
	dropTimelineSelection,
	type SelectTimelineItem,
	type TimelineSelection,
} from "../timeline/core/timelineSelection";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";

interface UseCaptionCommandsParams {
	clipRegions: ClipRegion[];
	autoCaptions: CaptionCue[];
	update: UpdateEditTimeline;
	select: SelectTimelineItem;
	setSelection: Dispatch<SetStateAction<TimelineSelection>>;
	setActiveEffectSection: Dispatch<SetStateAction<EditorEffectSection>>;
	videoPlaybackRef: RefObject<VideoPlaybackRef | null>;
	mapSourceTimeToTimelineTime: (timeMs: number) => number;
	handleSeek: (time: number, options?: { pause?: boolean }) => void;
}

export function useCaptionCommands({
	clipRegions,
	autoCaptions,
	update,
	select,
	setSelection,
	setActiveEffectSection,
	videoPlaybackRef,
	mapSourceTimeToTimelineTime,
	handleSeek,
}: UseCaptionCommandsParams) {
	const handleSelectCaption = useCallback(
		(id: string | null) => {
			select("caption", id);
			if (!id) return;
			setActiveEffectSection("captions");
			const cue = autoCaptions.find((value) => value.id === id);
			if (cue) {
				handleSeek(mapSourceTimeToTimelineTime(cue.startMs) / 1000, { pause: true });
			}
		},
		[autoCaptions, handleSeek, mapSourceTimeToTimelineTime, select, setActiveEffectSection],
	);

	const handleBeginCaptionEdit = useCallback(
		(id: string) => {
			videoPlaybackRef.current?.cancelCaptionEdit();
			select("caption", id);
		},
		[select, videoPlaybackRef],
	);

	const handleCaptionTextEdit = useCallback(
		(id: string, text: string) => {
			update("autoCaptions", (captions) => {
				const cue = captions.find((value) => value.id === id);
				if (!cue) return captions;

				const words = normalizeCaptionWords(cue);
				if (words.length === 0) {
					const normalized = normalizeCaptionEditText(text);
					return captions.map((value) =>
						value.id === id ? { ...value, text: normalized } : value,
					);
				}

				const target: CaptionEditTarget = {
					id: cue.id,
					startMs: cue.startMs,
					endMs: cue.endMs,
					text: cue.text,
					words: words.map((word, index) => ({
						cueId: cue.id,
						cueWordIndex: index,
						startMs: word.startMs,
						endMs: word.endMs,
						text: word.text,
						leadingSpace: Boolean(word.leadingSpace),
					})),
				};
				return updateCaptionCuesForEditedTarget(captions, target, text);
			});
		},
		[update],
	);

	const cancelEdit = useCallback(
		() => videoPlaybackRef.current?.cancelCaptionEdit(),
		[videoPlaybackRef],
	);
	const handleCaptionRetime = useCallback(
		(id: string, span: CaptionRetimeSpan) => {
			cancelEdit();
			update("autoCaptions", (captions) => retimeCue(captions, id, span));
		},
		[cancelEdit, update],
	);
	const handleCaptionSplit = useCallback(
		(id: string, atMs: number) => {
			cancelEdit();
			update("autoCaptions", (captions) => splitCue(captions, id, atMs));
		},
		[cancelEdit, update],
	);
	const handleCaptionMerge = useCallback(
		(idA: string, idB: string) => {
			cancelEdit();
			update("autoCaptions", (captions) => mergeCues(captions, idA, idB));
		},
		[cancelEdit, update],
	);
	const handleCaptionDelete = useCallback(
		(id: string) => {
			cancelEdit();
			setSelection((current) =>
				dropTimelineSelection(current, "caption", (selectedId) => selectedId === id),
			);
			update("autoCaptions", (captions) => deleteCue(captions, id));
		},
		[cancelEdit, update, setSelection],
	);

	const handleCaptionAdded = useCallback(
		(span: Span) => {
			const clip = findClipAtTimelineTime(span.start, clipRegions);
			if (!clip) return;
			cancelEdit();
			const newCue = createCaptionCue(captionSpanToSource(clip, span));
			update("autoCaptions", (captions) => addCue(captions, newCue));
			select("caption", newCue.id);
			setActiveEffectSection("captions");
			handleSeek(span.start / 1000, { pause: true });
		},
		[cancelEdit, handleSeek, clipRegions, select, setActiveEffectSection, update],
	);

	const handleClearAutoCaptions = useCallback(() => {
		cancelEdit();
		setSelection((current) => dropTimelineSelection(current, "caption", () => true));
		update("autoCaptions", []);
		update("autoCaptionSettings", (current) => ({ ...current, enabled: false }));
	}, [cancelEdit, setSelection, update]);

	return useMemo(
		() => ({
			handleSelectCaption,
			handleBeginCaptionEdit,
			handleCaptionTextEdit,
			handleCaptionRetime,
			handleCaptionSplit,
			handleCaptionMerge,
			handleCaptionDelete,
			handleCaptionAdded,
			handleClearAutoCaptions,
		}),
		[
			handleSelectCaption,
			handleBeginCaptionEdit,
			handleCaptionTextEdit,
			handleCaptionRetime,
			handleCaptionSplit,
			handleCaptionMerge,
			handleCaptionDelete,
			handleCaptionAdded,
			handleClearAutoCaptions,
		],
	);
}
