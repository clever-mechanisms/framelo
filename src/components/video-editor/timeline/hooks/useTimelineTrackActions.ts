import { useCallback, useMemo, useState } from "react";
import { formatBinding } from "@/lib/shortcuts";
import { getPlayheadTimeMs } from "../../videoPlayback/playheadStore";
import type { TimelineShortcutBindings, TimelineTrackActions } from "../core/timelineTypes";

/** Next free lane index for a new annotation or audio layer. */
function getNextTrackIndex(regions: { trackIndex?: number }[]) {
	return regions.length > 0
		? Math.max(...regions.map((region) => region.trackIndex ?? 0)) + 1
		: 0;
}

interface TimelineTrackActionsParams {
	keyShortcuts: TimelineShortcutBindings;
	annotationRegions: { trackIndex?: number }[];
	audioRegions: { trackIndex?: number }[];
	handleAddZoom: () => void;
	handleAddAnnotation: (trackIndex?: number) => void;
	handleAddAudio: (trackIndex?: number) => Promise<void>;
	addCaptionAtMs: (startMs: number) => void;
}

/**
 * What the track headers and the toolbar add: blocks at the playhead, new layers below the
 * last one, and the cutting help dialog.
 */
export function useTimelineTrackActions({
	keyShortcuts,
	annotationRegions,
	audioRegions,
	handleAddZoom,
	handleAddAnnotation,
	handleAddAudio,
	addCaptionAtMs,
}: TimelineTrackActionsParams) {
	const [cuttingHelpOpen, setCuttingHelpOpen] = useState(false);
	const trackActions = useMemo<TimelineTrackActions>(
		() => ({
			onAddZoom: handleAddZoom,
			onAddAnnotation: handleAddAnnotation,
			onAddAudio: (trackIndex) => void handleAddAudio(trackIndex),
			onAddCaption: () => addCaptionAtMs(getPlayheadTimeMs()),
			onOpenCuttingHelp: () => setCuttingHelpOpen(true),
			shortcuts: {
				addZoom: formatBinding(keyShortcuts.addZoom),
				addAnnotation: formatBinding(keyShortcuts.addAnnotation),
			},
		}),
		[addCaptionAtMs, handleAddAnnotation, handleAddAudio, handleAddZoom, keyShortcuts],
	);
	const handleAddAnnotationLayer = useCallback(
		() => handleAddAnnotation(getNextTrackIndex(annotationRegions)),
		[annotationRegions, handleAddAnnotation],
	);
	const handleAddAudioLayer = useCallback(
		() => void handleAddAudio(getNextTrackIndex(audioRegions)),
		[audioRegions, handleAddAudio],
	);
	return {
		trackActions,
		cuttingHelpOpen,
		setCuttingHelpOpen,
		handleAddAnnotationLayer,
		handleAddAudioLayer,
	};
}
