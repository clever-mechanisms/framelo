import { useMemo } from "react";
import type { TimelineSelectHandlers } from "../core/timelineSelection";

interface TimelineSelectCallbacks {
	handleSelectZoom: (id: string | null) => void;
	handleSelectClip: (id: string | null) => void;
	handleSelectAnnotation: (id: string | null) => void;
	handleSelectAudio: (id: string | null) => void;
	handleSelectCaption: (id: string | null) => void;
}

/** The canvas's per-kind select callbacks, memoized so the canvas rows re-render only when they change. */
export function useTimelineSelectHandlers({
	handleSelectZoom,
	handleSelectClip,
	handleSelectAnnotation,
	handleSelectAudio,
	handleSelectCaption,
}: TimelineSelectCallbacks) {
	return useMemo<TimelineSelectHandlers>(
		() => ({
			zoom: handleSelectZoom,
			clip: handleSelectClip,
			annotation: handleSelectAnnotation,
			audio: handleSelectAudio,
			caption: handleSelectCaption,
		}),
		[
			handleSelectAnnotation,
			handleSelectAudio,
			handleSelectCaption,
			handleSelectClip,
			handleSelectZoom,
		],
	);
}
