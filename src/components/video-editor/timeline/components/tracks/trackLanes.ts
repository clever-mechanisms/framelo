import type { Span } from "dnd-timeline";
import type {
	SourceAudioTrackSettings,
	SourceAudioTrackWithPeaks,
} from "@/lib/scene/model/audioTypes";
import {
	CAPTION_ROW_ID,
	CLIP_ROW_ID,
	SOURCE_AUDIO_ROW_ID,
	ZOOM_ROW_ID,
} from "../../core/constants";
import {
	getAnnotationTrackIndex,
	getAnnotationTrackRowId,
	getAudioTrackIndex,
	getAudioTrackRowId,
	isAnnotationTrackRowId,
	isAudioTrackRowId,
} from "../../core/rows";
import type { TimelineSelectHandlers, TimelineSelection } from "../../core/timelineSelection";
import type { TimelineRenderItem } from "../../core/timelineTypes";
import type { ZoomLaneVisuals } from "../../core/zoomActivityTicks";
import { getTimelineLaneCount } from "../../timelineLayout";
import type { GhostLane, GhostLaneKind } from "../viewport/useGhostLane";
import type { TimelineTrackActions } from "./TrackHeader";

/** The kinds of timeline rows, top to bottom. */
export type TrackKind = "caption" | "video" | "sourceAudio" | "zoom" | "annotation" | "audio";

/** One timeline row: its kind, id and items, and where it sits among the rows of its kind. */
export interface TrackLane {
	kind: TrackKind;
	rowId: string;
	items: TimelineRenderItem[];
	/** Position among the rows of this kind, and how many there are. */
	position: number;
	count: number;
	/** The track the header's add button adds to. */
	trackIndex: number;
	/** Zoom only: the compact height, when more rows follow it. */
	compact?: boolean;
	/** Video only: the name sits in the band above the caption lane. */
	headerAboveCaptions?: boolean;
	/** Source audio only: the recorded track the clip waveforms come from. */
	sourceAudioTrack?: SourceAudioTrackWithPeaks;
}

/** A video clip with where it is drawn (seam gutters inset it). */
type ClipLaneItem = TimelineRenderItem & { displaySpan: Span };

/** What the rows share: selection, clip layout, live drag previews and the add ghosts. */
export interface TrackLaneContext extends ZoomLaneVisuals {
	selection: TimelineSelection;
	selectHandlers?: TimelineSelectHandlers;
	selectAllBlocksActive: boolean;
	clipPresentation: ClipLaneItem[];
	direction: string;
	videoPath?: string | null;
	hiddenIds: Set<string>;
	liveSpanPreviewById?: Record<string, Span>;
	getSourceAudioTrackSettingsForClip?: (clipId: string | null) => SourceAudioTrackSettings;
	onKeyframeClick: (id: string, timeMs: number) => void;
	trackActions?: TimelineTrackActions;
	ghostLanes: Record<GhostLaneKind, GhostLane>;
}

type TrackBuckets = Map<number, TimelineRenderItem[]>;

function addToTrackBucket(buckets: TrackBuckets, trackIndex: number, item: TimelineRenderItem) {
	const bucket = buckets.get(trackIndex);
	if (bucket) bucket.push(item);
	else buckets.set(trackIndex, [item]);
}

/**
 * One row per track, in track order. One Text and shapes lane and one Audio lane are always
 * shown, so their + is there from the start; an empty lane is track 0, where the first item goes.
 */
function toTrackRows(buckets: TrackBuckets, getRowId: (trackIndex: number) => string) {
	if (buckets.size === 0) buckets.set(0, []);
	return Array.from(buckets.entries())
		.sort(([left], [right]) => left - right)
		.map(([trackIndex, rowItems]) => ({ rowId: getRowId(trackIndex), items: rowItems }));
}

/** Splits the timeline items into the clip, zoom and caption lanes and the track rows. */
export function groupTimelineItems(items: TimelineRenderItem[]) {
	const clipItems: TimelineRenderItem[] = [];
	const zoomItems: TimelineRenderItem[] = [];
	const captionItems: TimelineRenderItem[] = [];
	const annotationBuckets: TrackBuckets = new Map();
	const audioBuckets: TrackBuckets = new Map();

	for (const item of items) {
		if (item.rowId === CLIP_ROW_ID) clipItems.push(item);
		else if (item.rowId === ZOOM_ROW_ID) zoomItems.push(item);
		else if (item.rowId === CAPTION_ROW_ID) captionItems.push(item);
		else if (isAnnotationTrackRowId(item.rowId))
			addToTrackBucket(annotationBuckets, getAnnotationTrackIndex(item.rowId), item);
		else if (isAudioTrackRowId(item.rowId))
			addToTrackBucket(audioBuckets, getAudioTrackIndex(item.rowId), item);
	}

	return {
		clipItems,
		zoomItems,
		captionItems,
		annotationRows: toTrackRows(annotationBuckets, getAnnotationTrackRowId),
		audioRows: toTrackRows(audioBuckets, getAudioTrackRowId),
	};
}

type TimelineItemGroups = ReturnType<typeof groupTimelineItems>;

function singleLane(kind: TrackKind, rowId: string, items: TimelineRenderItem[]): TrackLane {
	return { kind, rowId, items, position: 0, count: 1, trackIndex: 0 };
}

function trackLanes(
	kind: "annotation" | "audio",
	rows: { rowId: string; items: TimelineRenderItem[] }[],
	getTrackIndex: (rowId: string) => number,
): TrackLane[] {
	return rows.map(({ rowId, items }, position) => ({
		kind,
		rowId,
		items,
		position,
		count: rows.length,
		trackIndex: getTrackIndex(rowId),
	}));
}

/**
 * The rows top to bottom: captions (while captions are on or exist), video, the recording's
 * audio tracks (when shown), zoom, then the text-and-shapes and audio tracks.
 */
export function buildTrackLanes(
	groups: TimelineItemGroups,
	sourceAudioTracks: SourceAudioTrackWithPeaks[],
	captionsEnabled: boolean,
): TrackLane[] {
	const showCaptionLane = captionsEnabled || groups.captionItems.length > 0;
	const lanes: TrackLane[] = [];
	if (showCaptionLane) lanes.push(singleLane("caption", CAPTION_ROW_ID, groups.captionItems));
	lanes.push({
		...singleLane("video", CLIP_ROW_ID, groups.clipItems),
		headerAboveCaptions: showCaptionLane,
	});
	const sourceAudioItems = groups.clipItems.filter((item) => item.showSourceAudio);
	sourceAudioTracks.forEach((track, position) => {
		lanes.push({
			kind: "sourceAudio",
			rowId: `${SOURCE_AUDIO_ROW_ID}-${track.id}`,
			items: sourceAudioItems,
			position,
			count: sourceAudioTracks.length,
			trackIndex: position,
			sourceAudioTrack: track,
		});
	});
	const lanesBelowZoom =
		groups.annotationRows.length + groups.audioRows.length + sourceAudioTracks.length;
	lanes.push(
		{ ...singleLane("zoom", ZOOM_ROW_ID, groups.zoomItems), compact: lanesBelowZoom > 0 },
		...trackLanes("annotation", groups.annotationRows, getAnnotationTrackIndex),
		...trackLanes("audio", groups.audioRows, getAudioTrackIndex),
	);
	return lanes;
}

/** How many lanes the canvas lays out (it sizes itself before the rows render). */
export function countTimelineLanes(items: TimelineRenderItem[], sourceAudioLanes: number) {
	const annotationRowIds = new Set<string>();
	const audioRowIds = new Set<string>();
	for (const item of items) {
		if (isAnnotationTrackRowId(item.rowId)) annotationRowIds.add(item.rowId);
		if (isAudioTrackRowId(item.rowId)) audioRowIds.add(item.rowId);
	}
	return getTimelineLaneCount({
		annotationLanes: annotationRowIds.size,
		audioLanes: audioRowIds.size,
		sourceAudioLanes,
	});
}
