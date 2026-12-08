import type { Span } from "dnd-timeline";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import type {
	AudioRegion,
	SourceAudioTrackMeta,
	SourceAudioTrackSettings,
} from "@/lib/scene/model/audioTypes";
import type { CaptionCue } from "@/lib/scene/model/captions";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { AutoZoomPreset, ZoomFocus, ZoomMode, ZoomRegion } from "@/lib/scene/model/zoom";
import type { ShortcutBinding } from "@/lib/shortcuts";
import type { TimelineSelection } from "./timelineSelection";

export interface ClipSequenceSpan extends Span {
	/** Insertion index after removing the active clip from the ordered sequence. */
	sequenceIndex?: number;
}

export interface TimelineRegionSpan {
	id: string;
	start: number;
	end: number;
	rowId: string;
}

export interface TimelineRegion {
	id: string;
	startMs: number;
	endMs: number;
}

export interface TimelineAudioRegion extends TimelineRegion {
	trackIndex?: number;
}

export interface TimelineShortcutBindings {
	addKeyframe: ShortcutBinding;
	addZoom: ShortcutBinding;
	splitClip: ShortcutBinding;
	addAnnotation: ShortcutBinding;
	deleteSelected: ShortcutBinding;
}

export interface TimelineRenderItem {
	id: string;
	rowId: string;
	span: Span;
	sourceSpan?: Span;
	label: string;
	audioPath?: string;
	audioGain?: number;
	audioNormalize?: boolean;
	zoomDepth?: number;
	zoomScale?: number;
	zoomMode?: ZoomMode;
	speedValue?: number;
	showSourceAudio?: boolean;
	muted?: boolean;
	/** Mask keyframes, in ms from the item start (blur annotations with keyframes). */
	keyframeOffsetsMs?: number[];
	variant: "zoom" | "clip" | "annotation" | "audio" | "caption";
}

export interface DndEngineConfig {
	totalMs: number;
	minItemDurationMs: number;
	minVisibleRangeMs: number;
	allRegionSpans: TimelineRegionSpan[];
	hasOverlap: (newSpan: Span, excludeId?: string, rowId?: string) => boolean;
}

/** What the track headers can do, plus the shortcut labels their tooltips show. */
export interface TimelineTrackActions {
	onAddZoom: () => void;
	onAddAnnotation: (trackIndex: number) => void;
	onAddAudio: (trackIndex: number) => void;
	onAddCaption: () => void;
	onOpenCuttingHelp: () => void;
	shortcuts: {
		addZoom: string;
		addAnnotation: string;
	};
}

/**
 * The timeline does not take the playhead time as a prop: a playhead commit (~20 Hz while
 * playing) would re-render the whole timeline. Only `PlaybackCursor` subscribes to the
 * playhead store; actions (split, add caption/zoom/annotation/audio, zoom anchor) read it
 * with `getPlayheadTimeMs()` when they run. Keep the props referentially stable: the
 * component is memoized.
 */
export interface TimelineEditorProps {
	videoDuration: number;
	onSeek: (time: number) => void;
	cursorTelemetry: CursorTelemetryPoint[];
	keystrokeTimesMs?: number[];
	zoomInDurationMs?: number;
	zoomOutDurationMs?: number;
	autoSuggestZoomsTrigger: number;
	onAutoSuggestZoomsConsumed: () => void;
	/** Skips the automatic suggestion run for a fresh recording; the manual button still works. */
	disableAutoSuggestedZooms: boolean;
	zoomRegions: ZoomRegion[];
	onZoomAdded: (span: Span) => void;
	onZoomSuggested: (span: Span, focus: ZoomFocus) => void;
	onZoomSpanChange: (id: string, span: Span) => void;
	onZoomDelete: (id: string) => void;
	/** The selected block; a caption is selected by its fragment id. */
	selection: TimelineSelection;
	/** Deselects every block kind. */
	onClearSelection: () => void;
	onSelectZoom: (id: string | null) => void;
	clipRegions: ClipRegion[];
	onClipSplit: (splitMs: number) => void;
	onClipSpanChange: (id: string, span: ClipSequenceSpan) => void;
	onClipDelete: (id: string) => void;
	onSelectClip: (id: string | null) => void;
	annotationRegions: AnnotationRegion[];
	onAnnotationAdded: (span: Span, trackIndex?: number) => void;
	onAnnotationSpanChange: (id: string, span: Span, trackIndex?: number) => void;
	onAnnotationDelete: (id: string) => void;
	onSelectAnnotation: (id: string | null) => void;
	audioRegions: AudioRegion[];
	onAudioAdded: (span: Span, audioPath: string, trackIndex?: number) => void;
	onAudioSpanChange: (id: string, span: Span, trackIndex?: number) => void;
	onAudioDelete: (id: string) => void;
	onSelectAudio: (id: string | null) => void;
	captionRegions: CaptionCue[];
	onCaptionSpanChange: (id: string, span: Span) => void;
	onCaptionDelete: (id: string) => void;
	onCaptionAdded: (span: Span) => void;
	captionsEnabled: boolean;
	captionQuickAddEnabled: boolean;
	onSelectCaption: (id: string | null) => void;
	videoPath: string | null;
	videoSourcePath: string | null;
	cursorTelemetrySourcePath: string | null;
	showSourceAudioTrack: boolean;
	sourceAudioResourceVersion: number;
	onSourceAudioAvailabilityChange: (available: boolean) => void;
	getSourceAudioTrackSettingsForClip: (clipId: string | null) => SourceAudioTrackSettings;
	onSourceAudioTracksMetaChange: (tracks: SourceAudioTrackMeta) => void;
}

export interface TimelineEditorHandle {
	addZoom: () => void;
	suggestZooms: (
		options?: boolean | { quiet?: boolean; replaceAuto?: boolean; preset?: AutoZoomPreset },
	) => void | Promise<void>;
	regenerateAutoZooms?: (options?: {
		preset?: AutoZoomPreset;
		quiet?: boolean;
	}) => void | Promise<void>;
	splitClip: () => void;
	addAnnotation: (trackIndex?: number) => void;
	addAudio: (trackIndex?: number) => Promise<void>;
	keyframes: { id: string; time: number }[];
}
