export const TIMELINE_AXIS_HEIGHT_PX = 20;
export const TIMELINE_ROW_MIN_HEIGHT_PX = 32;
export const TIMELINE_CLIP_ROW_HEIGHT_PX = TIMELINE_ROW_MIN_HEIGHT_PX * 2;
/** The caption lane overlays the lower strip of the video row, starting this far down. */
export const CAPTION_LANE_TOP_PX = 36;
/** Height of the caption lane inside the video row. */
export const CAPTION_LANE_HEIGHT_PX = 20;

function normalizeRowCount(rowCount: number) {
	if (!Number.isFinite(rowCount)) {
		return 0;
	}

	return Math.max(0, Math.floor(rowCount));
}

export function getTimelineRowsMinHeightPx(rowCount: number) {
	const count = normalizeRowCount(rowCount);
	if (!count) return 0;
	// Clip stays full height. Zoom shares its space only when another lane exists.
	const laneRows = count === 2 ? 2 : count - 1;
	return TIMELINE_CLIP_ROW_HEIGHT_PX + laneRows * TIMELINE_ROW_MIN_HEIGHT_PX + count * 2;
}

export function getTimelineContentMinHeightPx(rowCount: number) {
	return TIMELINE_AXIS_HEIGHT_PX + getTimelineRowsMinHeightPx(rowCount);
}

/** Width of the named track headers on the left of every timeline row. */
export const TIMELINE_TRACK_HEADER_WIDTH_PX = 156;

/** Number of lanes that layered regions (text and shapes, audio files) occupy. */
export function countTimelineTrackLanes(regions: readonly { trackIndex?: number }[]) {
	return new Set(regions.map((region) => region.trackIndex ?? 0)).size;
}

/**
 * Lanes the timeline shows: Video, Zoom, the recorded-audio lanes, and at least one
 * (possibly empty) Text and shapes lane and one Audio lane.
 */
export function getTimelineLaneCount({
	annotationLanes,
	audioLanes,
	sourceAudioLanes,
}: {
	annotationLanes: number;
	audioLanes: number;
	sourceAudioLanes: number;
}) {
	return 2 + sourceAudioLanes + Math.max(1, annotationLanes) + Math.max(1, audioLanes);
}
