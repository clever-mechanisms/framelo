import type { RefObject } from "react";
import { enablePitchPreservingPlayback } from "@/lib/mediaTiming";
import type { FrameTimeline } from "@/lib/scene/editTimeline";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import type { CursorSettings, SceneSettings, SceneSettingsGroup } from "@/lib/scene/sceneSettings";

// React → PreviewSceneEngine: one commit's props, and what changed between two commits. Every
// check compares by reference or value, never deeply. The first commit (`prev` null) counts as
// every input changing, as a mount runs every effect once. The engine reacts in `setInputs`.

/** One React commit's props, as `PreviewSceneEngine.setInputs` takes them. */
export interface PreviewSceneInputs {
	settings: SceneSettings;
	/** The regions, cursor and captions; its lists keep their identity between unrelated edits. */
	timeline: FrameTimeline;
	/** Timeline time in seconds, as React last committed it. */
	timelineTime: number;
	/** Source time in seconds at `timelineTime`. */
	sourceTime: number;
	isPlaying: boolean;
	selectedZoomId: string | null;
	volume: number;
	/** An export is running: the preview stops rendering. */
	suspended: boolean;
	/** The Pixi renderer is mounted. */
	pixiReady: boolean;
	/** The source video has a frame to show. */
	videoReady: boolean;
	videoPath: string;
	/** Bumped when the cursor overlay joins the scene. */
	cursorOverlayGeneration: number;
	onError: (error: string) => void;
	/** Shows the zoom focus box of `region` after a layout. */
	updateFocusOverlay: (region: ZoomRegion | null) => void;
	/** Lays the webcam bubble out; a new one means its layout inputs changed. */
	layoutWebcamBubble: (zoomScale: number) => void;
	/** Media that pauses and resumes with the renderer. */
	backgroundVideo: RefObject<HTMLVideoElement | null>;
	webcamVideo: RefObject<HTMLVideoElement | null>;
}

type Inputs = PreviewSceneInputs;

/** The cursor fields the overlay is styled from (not visibility or the telemetry edits). */
const CURSOR_OVERLAY_FIELDS = [
	"style",
	"size",
	"smoothing",
	"springStiffnessMultiplier",
	"springDampingMultiplier",
	"springMassMultiplier",
	"motionBlur",
	"clickEffect",
	"clickEffectColor",
	"clickEffectScale",
	"clickEffectOpacity",
	"clickEffectDurationMs",
	"clickBounce",
	"clickBounceDuration",
	"sway",
	"pressShrink",
	"hideWhenIdle",
	"hideWhenIdleDelayMs",
] as const satisfies readonly (keyof CursorSettings)[];

export function changed(prev: Inputs | null, next: Inputs, key: keyof Inputs): boolean {
	return prev === null || prev[key] !== next[key];
}

function settingsChanged(prev: Inputs | null, next: Inputs, group: SceneSettingsGroup): boolean {
	return prev === null || prev.settings[group] !== next.settings[group];
}

export function timelineChanged(
	prev: Inputs | null,
	next: Inputs,
	key: keyof FrameTimeline,
): boolean {
	return prev === null || prev.timeline[key] !== next.timeline[key];
}

/** The stage geometry: the crop, the frame's shape and the DOM layers a layout repositions. */
export function stageLayoutChanged(prev: Inputs | null, next: Inputs): boolean {
	if (prev === null) return true;
	const before = prev.settings.frame;
	const after = next.settings.frame;
	return (
		prev.updateFocusOverlay !== next.updateFocusOverlay ||
		prev.layoutWebcamBubble !== next.layoutWebcamBubble ||
		prev.settings.crop !== next.settings.crop ||
		before.borderRadius !== after.borderRadius ||
		before.border !== after.border ||
		before.deviceFrame !== after.deviceFrame ||
		before.padding !== after.padding
	);
}

/** The renderer mounted or unmounted, or the video gained or lost its frame. */
export function readinessChanged(prev: Inputs | null, next: Inputs): boolean {
	return changed(prev, next, "pixiReady") || changed(prev, next, "videoReady");
}

/** An export started or ended, or the renderer mounted or unmounted. */
export function suspensionChanged(prev: Inputs | null, next: Inputs): boolean {
	return changed(prev, next, "pixiReady") || changed(prev, next, "suspended");
}

export function zoomBlurAmountChanged(prev: Inputs | null, next: Inputs): boolean {
	return (
		prev === null || prev.settings.zoomMotionBlur.amount !== next.settings.zoomMotionBlur.amount
	);
}

function zoomBlurTuningChanged(prev: Inputs | null, next: Inputs): boolean {
	return (
		prev === null || prev.settings.zoomMotionBlur.tuning !== next.settings.zoomMotionBlur.tuning
	);
}

export function colorGradeChanged(prev: Inputs | null, next: Inputs): boolean {
	return prev === null || prev.settings.frame.colorGrade !== next.settings.frame.colorGrade;
}

/**
 * An edit that changes the composed frame without moving the clock: the zooms, the camera, the
 * cursor and its telemetry, the zoom blur, the colour grade, the annotations (the ticker
 * composes their masks). A paused preview composes one exact frame for it.
 */
export function pausedFrameChanged(prev: Inputs | null, next: Inputs): boolean {
	return (
		timelineChanged(prev, next, "zoomRegions") ||
		settingsChanged(prev, next, "camera") ||
		timelineChanged(prev, next, "cursorTelemetry") ||
		settingsChanged(prev, next, "cursor") ||
		zoomBlurAmountChanged(prev, next) ||
		zoomBlurTuningChanged(prev, next) ||
		colorGradeChanged(prev, next) ||
		timelineChanged(prev, next, "annotationRegions")
	);
}

/**
 * The ticker wakes for a new playing state, an externally driven playhead change (it may alter
 * the composed frame) and, once ready, a new webcam layout (the frame lays the bubble out).
 */
export function wakeChanged(prev: Inputs | null, next: Inputs): boolean {
	return (
		changed(prev, next, "isPlaying") ||
		changed(prev, next, "timelineTime") ||
		(changed(prev, next, "layoutWebcamBubble") && next.pixiReady && next.videoReady)
	);
}

/**
 * Keyed on single cursor fields: showing the cursor or editing the telemetry (loop, end
 * freeze) must not restyle and reset the overlay. A late overlay gets the current style.
 */
export function cursorStyleChanged(prev: Inputs | null, next: Inputs): boolean {
	if (prev === null || prev.pixiReady !== next.pixiReady) return true;
	if (prev.cursorOverlayGeneration !== next.cursorOverlayGeneration) return true;
	const before = prev.settings.cursor;
	const after = next.settings.cursor;
	for (const field of CURSOR_OVERLAY_FIELDS) {
		if (before[field] !== after[field]) return true;
	}
	return false;
}

/** The source video's volume (muted at zero). */
export function applyVolume(video: HTMLVideoElement | null, volume: number) {
	if (!video) return;
	enablePitchPreservingPlayback(video);
	const nextVolume = Math.max(0, Math.min(1, volume));
	video.volume = nextVolume;
	video.muted = nextVolume <= 0.001;
}
