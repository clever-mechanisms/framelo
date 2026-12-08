import { type RefObject, useCallback, useMemo } from "react";
import { toast } from "@/components/ui/toast";
import type { Translator } from "@/contexts/I18nContext";
import type { EditorIds } from "@/lib/scene/editorIds";
import {
	deleteTranscriptWords,
	type FlatWord,
	type TranscriptDeleteMode,
} from "../edits/transcriptEdits";
import type { TimelineState } from "../state/useTimelineState";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";
import { commitClipCut, useClipCutTargets } from "./commitClipCut";

interface UseTranscriptEditCommandsParams {
	timeline: TimelineState;
	ids: EditorIds;
	videoPlaybackRef: RefObject<VideoPlaybackRef | null>;
	mapSourceTimeToTimelineTime: (timeMs: number) => number;
	handleSeek: (time: number, options?: { pause?: boolean }) => void;
	t: Translator;
}

/** Edit by transcript: delete words from the captions, or cut them out of the video. */
export function useTranscriptEditCommands({
	timeline,
	ids,
	videoPlaybackRef,
	mapSourceTimeToTimelineTime,
	handleSeek,
	t,
}: UseTranscriptEditCommandsParams) {
	const { clipRegions, zoomRegions, annotationRegions, audioRegions, autoCaptions } =
		timeline.edit;
	const cutTargets = useClipCutTargets(timeline);

	const handleTranscriptDeleteWords = useCallback(
		(words: FlatWord[], mode: TranscriptDeleteMode) => {
			const result = deleteTranscriptWords(
				{ clipRegions, zoomRegions, annotationRegions, audioRegions, autoCaptions },
				words,
				mode,
				{ createId: () => ids.next("clip") },
			);
			if (result.status === "empty-timeline") {
				toast.error(
					t(
						"editor.transcript.cutAllRefused",
						"At least part of the video has to stay. Select fewer words to cut.",
					),
				);
				return false;
			}
			if (result.status !== "deleted") return false;

			videoPlaybackRef.current?.cancelCaptionEdit();
			commitClipCut(cutTargets, { clipRegions, autoCaptions }, result.state, result);
			if (mode === "video" && result.removedMs > 0) {
				toast.success(
					t("editor.transcript.cutDone", "Cut {{seconds}} s from the video", {
						seconds: (result.removedMs / 1000).toFixed(1),
					}),
				);
			}
			return true;
		},
		[
			annotationRegions,
			audioRegions,
			autoCaptions,
			clipRegions,
			cutTargets,
			ids,
			t,
			videoPlaybackRef,
			zoomRegions,
		],
	);

	const handleTranscriptSeekWord = useCallback(
		(word: FlatWord) => {
			handleSeek(mapSourceTimeToTimelineTime(word.startMs) / 1000);
		},
		[handleSeek, mapSourceTimeToTimelineTime],
	);

	return useMemo(
		() => ({ handleTranscriptDeleteWords, handleTranscriptSeekWord }),
		[handleTranscriptDeleteWords, handleTranscriptSeekWord],
	);
}
