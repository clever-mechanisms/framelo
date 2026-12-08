/**
 * The scene's appearance settings, grouped: everything that decides how a frame looks, apart
 * from the timeline (zooms, clips, annotations, captions) and the media.
 *
 * The preview, the exporter and project thumbnails all take one `SceneSettings`. Every field
 * inside a group is required, so a renderer or a persistence mapping that forgets one fails to
 * compile instead of silently falling back to a default.
 *
 * On disk (project files, editor preferences, saved looks) the same values keep their old flat
 * keys (`cursorClickBounceDuration`, `zoomEngine`, ...). `normalizeSceneSettings` reads that
 * flat shape (its field repairs live in `sceneFieldNormalizers.ts`) and
 * `sceneSettingsToProjectFields` (`sceneProjectFields.ts`) writes it back
 * (`sceneSettingsFromProjectFields` groups values that are already normalised); nothing else
 * maps between them.
 *
 * Pure module: no React and no UI. The value types still live next to the editor (Q12 moves
 * them under `src/lib/scene/`).
 */

import {
	type KeystrokeOverlaySettings,
	normalizeKeystrokeOverlaySettings,
} from "@/lib/keystrokeOverlay";
import type { CameraMotionSettings } from "@/lib/scene/camera/cameraSettings";
import {
	DEFAULT_ZOOM_ENGINE,
	normalizeZoomEngine,
	type ZoomTimelineSettings,
} from "@/lib/scene/camera/zoomTimeline";

export type { CameraMotionSettings };

import { CURSOR_MOTION_PRESETS } from "@/lib/scene/cursor/cursorMotionPresets";
import {
	DEFAULT_CURSOR_HIDE_WHEN_IDLE,
	DEFAULT_CURSOR_PRESS_SHRINK,
	normalizeCursorFreezeAtEndSeconds,
	normalizeCursorHideWhenIdleDelayMs,
} from "@/lib/scene/cursor/cursorVisibility";
import type { ColorGrade } from "@/lib/scene/frame/colorGrade";
import { normalizeColorGrade } from "@/lib/scene/frame/colorGrade";
import { type DeviceFrameSettings, normalizeDeviceFrame } from "@/lib/scene/frame/deviceFrame";
import {
	type FrameBorderSettings,
	type FrameShadowDetail,
	normalizeFrameBorder,
	normalizeFrameShadow,
} from "@/lib/scene/frame/frameStyle";
import {
	type CursorClickEffectStyle,
	type CursorStyle,
	DEFAULT_CURSOR_CLICK_EFFECT,
	DEFAULT_CURSOR_CLICK_EFFECT_COLOR,
	DEFAULT_CURSOR_CLICK_EFFECT_DURATION_MS,
	DEFAULT_CURSOR_CLICK_EFFECT_OPACITY,
	DEFAULT_CURSOR_CLICK_EFFECT_SCALE,
	DEFAULT_CURSOR_MOTION_BLUR,
	DEFAULT_CURSOR_SWAY,
	normalizeCursorClickEffectColor,
	normalizeCursorClickEffectStyle,
} from "@/lib/scene/model/cursor";
import type { CropRegion, Padding } from "@/lib/scene/model/framing";
import type { WebcamOverlaySettings } from "@/lib/scene/model/webcam";
import { DEFAULT_ZOOM_SMOOTHNESS, type ZoomMotionBlurTuning } from "@/lib/scene/model/zoom";
import { booleanOr, clampedOr } from "@/lib/valueNormalization";
import { DEFAULT_WALLPAPER_PATH } from "@/lib/wallpapers";
import {
	normalizeBackgroundBlur,
	normalizeCropRegion,
	normalizeCursorStyle,
	normalizePadding,
	normalizeWebcam,
	normalizeZoomMotionBlurAmount,
	normalizeZoomMotionBlurTuning,
	type RawRecord,
} from "./sceneFieldNormalizers";

/** Background and the card the recording sits on. */
export interface FrameStyle {
	/** Image path, video path, colour or CSS gradient. */
	wallpaper: string;
	backgroundBlur: number;
	padding: Padding;
	/** Corner radius in percent of the shorter side. */
	borderRadius: number;
	/** 0 hides the shadow. */
	shadowIntensity: number;
	/** Fine-tuning on top of `shadowIntensity`. */
	shadow: FrameShadowDetail;
	border: FrameBorderSettings;
	deviceFrame: DeviceFrameSettings;
	colorGrade: ColorGrade;
}

/** Blur while the zoom camera moves. */
interface ZoomMotionBlurSettings {
	/** 0 turns it off. */
	amount: number;
	/** Developer tuning; never persisted (always the default after a load). */
	tuning: ZoomMotionBlurTuning;
}

/** The drawn cursor, its click effects, and the telemetry edits (loop, end freeze). */
export interface CursorSettings {
	show: boolean;
	loop: boolean;
	style: CursorStyle;
	size: number;
	smoothing: number;
	springStiffnessMultiplier: number;
	springDampingMultiplier: number;
	springMassMultiplier: number;
	motionBlur: number;
	clickEffect: CursorClickEffectStyle;
	clickEffectColor: string;
	clickEffectScale: number;
	clickEffectOpacity: number;
	clickEffectDurationMs: number;
	clickBounce: number;
	clickBounceDuration: number;
	sway: number;
	pressShrink: boolean;
	hideWhenIdle: boolean;
	hideWhenIdleDelayMs: number;
	freezeAtEndSeconds: number;
}

export type WebcamSettings = WebcamOverlaySettings;

export interface SceneSettings {
	frame: FrameStyle;
	/** Source crop, as fractions of the recording. */
	crop: CropRegion;
	camera: CameraMotionSettings;
	zoomMotionBlur: ZoomMotionBlurSettings;
	cursor: CursorSettings;
	webcam: WebcamSettings;
	keystrokeOverlay: KeystrokeOverlaySettings;
}

export type SceneSettingsGroup = keyof SceneSettings;

export const SCENE_SETTINGS_GROUPS: readonly SceneSettingsGroup[] = [
	"frame",
	"crop",
	"camera",
	"zoomMotionBlur",
	"cursor",
	"webcam",
	"keystrokeOverlay",
];

export const DEFAULT_BORDER_RADIUS_PERCENT = 8;

/** Zoom and cursor motion values a project without them gets (the Focused motion preset). */
const DEFAULT_MOTION_PRESET = CURSOR_MOTION_PRESETS.focused;

/**
 * Reads the scene fields of a project file, editor preferences or a saved look (flat keys,
 * including legacy ones: `showBlur`, `motionBlurEnabled`, cursor style `mono`, webcam
 * `cornerRadius` / `zoomScaleEffect`) and repairs each field: clamps, enum checks and defaults.
 * Anything that is not an object reads as an empty project.
 *
 * Callers that store `borderRadius` in pixels (version 1 projects, old preferences) convert it
 * first; `zoomSmoothness` is not user-editable and always reads as the default.
 */
export function normalizeSceneSettings(raw: unknown): SceneSettings {
	const editor = (raw && typeof raw === "object" ? raw : {}) as RawRecord;
	return {
		frame: {
			wallpaper:
				typeof editor.wallpaper === "string" ? editor.wallpaper : DEFAULT_WALLPAPER_PATH,
			backgroundBlur: normalizeBackgroundBlur(editor),
			padding: normalizePadding(editor.padding),
			borderRadius: clampedOr(editor.borderRadius, 0, 50, DEFAULT_BORDER_RADIUS_PERCENT),
			// Any number is kept as stored, NaN included (the old projects' behaviour).
			shadowIntensity:
				typeof editor.shadowIntensity === "number" ? editor.shadowIntensity : 0.67,
			shadow: normalizeFrameShadow(editor.frameShadow),
			border: normalizeFrameBorder(editor.frameBorder),
			deviceFrame: normalizeDeviceFrame(editor.deviceFrame),
			colorGrade: normalizeColorGrade(editor.colorGrade),
		},
		crop: normalizeCropRegion(editor.cropRegion),
		camera: {
			engine: normalizeZoomEngine(editor.zoomEngine),
			classicMode: booleanOr(editor.zoomClassicMode, false),
			smoothness: DEFAULT_ZOOM_SMOOTHNESS,
			connectZooms: booleanOr(editor.connectZooms, true),
			zoomInDurationMs: clampedOr(
				editor.zoomInDurationMs,
				60,
				4000,
				DEFAULT_MOTION_PRESET.zoomInDurationMs,
			),
			zoomOutDurationMs: clampedOr(
				editor.zoomOutDurationMs,
				60,
				4000,
				DEFAULT_MOTION_PRESET.zoomOutDurationMs,
			),
			springStiffnessMultiplier: clampedOr(
				editor.cameraSpringStiffnessMultiplier,
				0.25,
				3,
				1,
			),
			springDampingMultiplier: clampedOr(editor.cameraSpringDampingMultiplier, 0.25, 3, 1.13),
			springMassMultiplier: clampedOr(editor.cameraSpringMassMultiplier, 0.25, 3, 1.12),
		},
		zoomMotionBlur: {
			amount: normalizeZoomMotionBlurAmount(editor),
			tuning: normalizeZoomMotionBlurTuning(editor.zoomMotionBlurTuning),
		},
		cursor: {
			show: booleanOr(editor.showCursor, true),
			loop: booleanOr(editor.loopCursor, false),
			style: normalizeCursorStyle(editor.cursorStyle),
			size: clampedOr(editor.cursorSize, 0.5, 10, DEFAULT_MOTION_PRESET.cursorSize),
			smoothing: clampedOr(
				editor.cursorSmoothing,
				0,
				2,
				DEFAULT_MOTION_PRESET.cursorSmoothing,
			),
			springStiffnessMultiplier: clampedOr(
				editor.cursorSpringStiffnessMultiplier,
				0.25,
				3,
				DEFAULT_MOTION_PRESET.cursorSpringStiffnessMultiplier,
			),
			springDampingMultiplier: clampedOr(
				editor.cursorSpringDampingMultiplier,
				0.25,
				3,
				DEFAULT_MOTION_PRESET.cursorSpringDampingMultiplier,
			),
			springMassMultiplier: clampedOr(
				editor.cursorSpringMassMultiplier,
				0.25,
				3,
				DEFAULT_MOTION_PRESET.cursorSpringMassMultiplier,
			),
			motionBlur: clampedOr(editor.cursorMotionBlur, 0, 2, DEFAULT_CURSOR_MOTION_BLUR),
			clickEffect: normalizeCursorClickEffectStyle(
				editor.cursorClickEffect,
				DEFAULT_CURSOR_CLICK_EFFECT,
			),
			clickEffectColor: normalizeCursorClickEffectColor(
				editor.cursorClickEffectColor,
				DEFAULT_CURSOR_CLICK_EFFECT_COLOR,
			),
			clickEffectScale: clampedOr(
				editor.cursorClickEffectScale,
				0.5,
				2,
				DEFAULT_CURSOR_CLICK_EFFECT_SCALE,
			),
			clickEffectOpacity: clampedOr(
				editor.cursorClickEffectOpacity,
				0,
				1,
				DEFAULT_CURSOR_CLICK_EFFECT_OPACITY,
			),
			clickEffectDurationMs: clampedOr(
				editor.cursorClickEffectDurationMs,
				120,
				1200,
				DEFAULT_CURSOR_CLICK_EFFECT_DURATION_MS,
			),
			clickBounce: clampedOr(
				editor.cursorClickBounce,
				0,
				5,
				DEFAULT_MOTION_PRESET.cursorClickBounce,
			),
			clickBounceDuration: clampedOr(
				editor.cursorClickBounceDuration,
				60,
				500,
				DEFAULT_MOTION_PRESET.cursorClickBounceDuration,
			),
			sway: clampedOr(editor.cursorSway, 0, 2, DEFAULT_CURSOR_SWAY),
			pressShrink: booleanOr(editor.cursorPressShrink, DEFAULT_CURSOR_PRESS_SHRINK),
			hideWhenIdle: booleanOr(editor.cursorHideWhenIdle, DEFAULT_CURSOR_HIDE_WHEN_IDLE),
			hideWhenIdleDelayMs: normalizeCursorHideWhenIdleDelayMs(
				editor.cursorHideWhenIdleDelayMs,
			),
			freezeAtEndSeconds: normalizeCursorFreezeAtEndSeconds(editor.cursorFreezeAtEndSeconds),
		},
		webcam: normalizeWebcam(editor.webcam),
		keystrokeOverlay: normalizeKeystrokeOverlaySettings(editor.keystrokeOverlay),
	};
}

/**
 * Settings for a new scene (a fresh recording or a new editor): the same as an empty project,
 * except that new scenes use the timeline zoom camera.
 */
export const DEFAULT_SCENE_SETTINGS: SceneSettings = (() => {
	const empty = normalizeSceneSettings({});
	return { ...empty, camera: { ...empty.camera, engine: DEFAULT_ZOOM_ENGINE } };
})();

/** The zoom camera's inputs: the camera group, the crop and the timeline data it follows. */
export function getZoomTimelineSettings(
	settings: SceneSettings,
	timeline: Pick<ZoomTimelineSettings, "zoomRegions" | "cursorTelemetry" | "clipRegions">,
): ZoomTimelineSettings {
	const { camera } = settings;
	return {
		zoomEngine: camera.engine,
		zoomRegions: timeline.zoomRegions,
		cursorTelemetry: timeline.cursorTelemetry,
		clipRegions: timeline.clipRegions,
		cropRegion: settings.crop,
		connectZooms: camera.connectZooms,
		zoomClassicMode: camera.classicMode,
		zoomInDurationMs: camera.zoomInDurationMs,
		zoomOutDurationMs: camera.zoomOutDurationMs,
		cameraSpringStiffnessMultiplier: camera.springStiffnessMultiplier,
		cameraSpringDampingMultiplier: camera.springDampingMultiplier,
		cameraSpringMassMultiplier: camera.springMassMultiplier,
	};
}

/** The settings with the cursor shown or hidden; the same object when nothing changes. */
export function withCursorVisibility(settings: SceneSettings, show: boolean): SceneSettings {
	if (settings.cursor.show === show) return settings;
	return { ...settings, cursor: { ...settings.cursor, show } };
}
