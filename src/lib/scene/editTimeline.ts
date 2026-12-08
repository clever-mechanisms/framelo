import type { KeystrokeOverlayData } from "@/lib/keystrokeOverlay";
import { DEFAULT_MIC_NOISE_REMOVAL, type MicNoiseRemovalLevel } from "@/lib/voiceCleanup";
import type { AnnotationRegion } from "./model/annotations";
import type { AudioRegion, SourceAudioTrackSettings } from "./model/audioTypes";
import {
	type AutoCaptionSettings,
	type CaptionCue,
	DEFAULT_AUTO_CAPTION_SETTINGS,
} from "./model/captions";
import type { ClipRegion, TrimRegion } from "./model/clips";
import type { CursorTelemetryPoint } from "./model/cursor";
import type { SpeedRegion } from "./model/speed";
import type { ZoomRegion } from "./model/zoom";

/**
 * Everything the timeline edits, as a project stores it (`editTimelineReducer`): the regions of
 * every kind, the captions and the recorded-audio mix. How the scene looks is `SceneSettings`;
 * the two together are what a project stores.
 */
export type EditTimeline = {
	clipRegions: ClipRegion[];
	/** The source ranges the clips leave out, kept in step with the clips by the reducer. */
	trimRegions: TrimRegion[];
	speedRegions: SpeedRegion[];
	zoomRegions: ZoomRegion[];
	annotationRegions: AnnotationRegion[];
	audioRegions: AudioRegion[];
	autoCaptions: CaptionCue[];
	autoCaptionSettings: AutoCaptionSettings;
	sourceAudioTrackSettingsByClip: Record<string, SourceAudioTrackSettings>;
	defaultSourceAudioTrackSettings: SourceAudioTrackSettings;
	micNoiseRemoval: MicNoiseRemovalLevel;
};

export type EditTimelineKind = keyof EditTimeline;

/** The timeline of a new, empty editor. */
export const EMPTY_EDIT_TIMELINE: EditTimeline = {
	clipRegions: [],
	trimRegions: [],
	speedRegions: [],
	zoomRegions: [],
	annotationRegions: [],
	audioRegions: [],
	autoCaptions: [],
	autoCaptionSettings: DEFAULT_AUTO_CAPTION_SETTINGS,
	sourceAudioTrackSettingsByClip: {},
	defaultSourceAudioTrackSettings: {},
	micNoiseRemoval: DEFAULT_MIC_NOISE_REMOVAL,
};

const EDIT_TIMELINE_KINDS = Object.keys(EMPTY_EDIT_TIMELINE) as EditTimelineKind[];

/** Just the edit, out of a wider record that holds it (a project's editor state). */
export function pickEditTimeline(source: EditTimeline): EditTimeline {
	return Object.fromEntries(
		EDIT_TIMELINE_KINDS.map((kind) => [kind, source[kind]]),
	) as EditTimeline;
}

/** The one clip the editor laid over a whole new source, grown while the source grows. */
type AutoFullTrackClip = { id: string; endMs: number };

/** How the clips sit over the source footage (editor bookkeeping, not stored with the edit). */
export type TimelineSource = {
	/** The source footage length (ms; 0 while unknown); the trims are the part the clips skip. */
	durationMs: number;
	/** The clips are set up for this source: loaded, imported or laid over it on first sight. */
	clipsSetUp: boolean;
	autoFullTrackClip: AutoFullTrackClip | null;
};

/** The editor's timeline aggregate: the edit and how its clips sit over the source. */
export type EditTimelineState = { edit: EditTimeline; source: TimelineSource };

/** The timeline of a new editor, before any source. */
export const EMPTY_EDIT_TIMELINE_STATE: EditTimelineState = {
	edit: EMPTY_EDIT_TIMELINE,
	source: { durationMs: 0, clipsSetUp: false, autoFullTrackClip: null },
};

/**
 * The edit as the renderers draw it (the preview, the export and the project thumbnail): the
 * timeline's regions and captions, with the parts derived from the whole edit resolved.
 */
export type RenderTimeline = Pick<
	EditTimeline,
	| "clipRegions"
	| "trimRegions"
	| "zoomRegions"
	| "annotationRegions"
	| "audioRegions"
	| "autoCaptions"
	| "autoCaptionSettings"
> & {
	/** The speed regions with each clip's own speed merged in. */
	speedRegions: SpeedRegion[];
	/** The cursor after normalising and the loop / end-freeze edits. */
	cursorTelemetry: CursorTelemetryPoint[];
	/** Keystroke overlay groups on the timeline, or null when it is off. */
	keystrokeOverlay: KeystrokeOverlayData | null;
};

/** The parts of the render timeline a frame is drawn from (the preview and the frame renderer). */
export type FrameTimeline = Pick<
	RenderTimeline,
	| "clipRegions"
	| "zoomRegions"
	| "annotationRegions"
	| "autoCaptions"
	| "autoCaptionSettings"
	| "cursorTelemetry"
	| "keystrokeOverlay"
>;
