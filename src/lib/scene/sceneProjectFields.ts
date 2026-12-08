/**
 * The scene settings as project files, editor preferences and saved looks store them: flat keys
 * (`cursorClickBounceDuration`, `zoomEngine`, ...), mapped to and from the grouped `SceneSettings`.
 */

import type { KeystrokeOverlaySettings } from "@/lib/keystrokeOverlay";
import type { ZoomEngine } from "@/lib/scene/camera/zoomTimeline";
import type { ColorGrade } from "@/lib/scene/frame/colorGrade";
import type { DeviceFrameSettings } from "@/lib/scene/frame/deviceFrame";
import type { FrameBorderSettings, FrameShadowDetail } from "@/lib/scene/frame/frameStyle";
import type { CursorClickEffectStyle, CursorStyle } from "@/lib/scene/model/cursor";
import type { CropRegion, Padding } from "@/lib/scene/model/framing";
import type { WebcamOverlaySettings } from "@/lib/scene/model/webcam";
import type { ZoomMotionBlurTuning } from "@/lib/scene/model/zoom";
import type { SceneSettings } from "./sceneSettings";

/**
 * The scene fields as project files, editor preferences and saved looks store them (flat keys).
 * Key order here is the order a project file is written in.
 */
export interface SceneProjectFields {
	wallpaper: string;
	shadowIntensity: number;
	/** Shadow fine-tuning over `shadowIntensity`; absent in older projects. */
	frameShadow: FrameShadowDetail;
	/** Border around the recording; absent (off) in older projects. */
	frameBorder: FrameBorderSettings;
	/** Keystroke overlay; absent (off) in older projects. */
	keystrokeOverlay: KeystrokeOverlaySettings;
	/** Window or device frame around the recording; absent (none) in older projects. */
	deviceFrame: DeviceFrameSettings;
	backgroundBlur: number;
	zoomMotionBlur: number;
	zoomMotionBlurTuning: ZoomMotionBlurTuning;
	connectZooms: boolean;
	zoomInDurationMs: number;
	zoomOutDurationMs: number;
	showCursor: boolean;
	loopCursor: boolean;
	cursorStyle: CursorStyle;
	cursorSize: number;
	cursorSmoothing: number;
	cursorSpringStiffnessMultiplier: number;
	cursorSpringDampingMultiplier: number;
	cursorSpringMassMultiplier: number;
	cameraSpringStiffnessMultiplier: number;
	cameraSpringDampingMultiplier: number;
	cameraSpringMassMultiplier: number;
	zoomSmoothness: number;
	zoomClassicMode: boolean;
	/** Zoom camera; projects saved without it predate the timeline camera (legacy). */
	zoomEngine: ZoomEngine;
	cursorMotionBlur: number;
	cursorClickEffect: CursorClickEffectStyle;
	cursorClickEffectColor: string;
	cursorClickEffectScale: number;
	cursorClickEffectOpacity: number;
	cursorClickEffectDurationMs: number;
	cursorClickBounce: number;
	cursorClickBounceDuration: number;
	cursorSway: number;
	cursorPressShrink: boolean;
	cursorHideWhenIdle: boolean;
	cursorHideWhenIdleDelayMs: number;
	cursorFreezeAtEndSeconds: number;
	borderRadius: number;
	padding: Padding;
	cropRegion: CropRegion;
	colorGrade: ColorGrade;
	webcam: WebcamOverlaySettings;
}

/** The flat on-disk fields for these settings, in project-file key order. */
export function sceneSettingsToProjectFields(settings: SceneSettings): SceneProjectFields {
	const { frame, camera, zoomMotionBlur, cursor } = settings;
	return {
		wallpaper: frame.wallpaper,
		shadowIntensity: frame.shadowIntensity,
		frameShadow: frame.shadow,
		frameBorder: frame.border,
		keystrokeOverlay: settings.keystrokeOverlay,
		deviceFrame: frame.deviceFrame,
		backgroundBlur: frame.backgroundBlur,
		zoomMotionBlur: zoomMotionBlur.amount,
		zoomMotionBlurTuning: zoomMotionBlur.tuning,
		connectZooms: camera.connectZooms,
		zoomInDurationMs: camera.zoomInDurationMs,
		zoomOutDurationMs: camera.zoomOutDurationMs,
		showCursor: cursor.show,
		loopCursor: cursor.loop,
		cursorStyle: cursor.style,
		cursorSize: cursor.size,
		cursorSmoothing: cursor.smoothing,
		cursorSpringStiffnessMultiplier: cursor.springStiffnessMultiplier,
		cursorSpringDampingMultiplier: cursor.springDampingMultiplier,
		cursorSpringMassMultiplier: cursor.springMassMultiplier,
		cameraSpringStiffnessMultiplier: camera.springStiffnessMultiplier,
		cameraSpringDampingMultiplier: camera.springDampingMultiplier,
		cameraSpringMassMultiplier: camera.springMassMultiplier,
		zoomSmoothness: camera.smoothness,
		zoomClassicMode: camera.classicMode,
		zoomEngine: camera.engine,
		cursorMotionBlur: cursor.motionBlur,
		cursorClickEffect: cursor.clickEffect,
		cursorClickEffectColor: cursor.clickEffectColor,
		cursorClickEffectScale: cursor.clickEffectScale,
		cursorClickEffectOpacity: cursor.clickEffectOpacity,
		cursorClickEffectDurationMs: cursor.clickEffectDurationMs,
		cursorClickBounce: cursor.clickBounce,
		cursorClickBounceDuration: cursor.clickBounceDuration,
		cursorSway: cursor.sway,
		cursorPressShrink: cursor.pressShrink,
		cursorHideWhenIdle: cursor.hideWhenIdle,
		cursorHideWhenIdleDelayMs: cursor.hideWhenIdleDelayMs,
		cursorFreezeAtEndSeconds: cursor.freezeAtEndSeconds,
		borderRadius: frame.borderRadius,
		padding: frame.padding,
		cropRegion: settings.crop,
		colorGrade: frame.colorGrade,
		webcam: settings.webcam,
	};
}

/**
 * Groups flat fields that are already normalised (editor preferences, a saved look merged over
 * the current settings). Values are taken as they are; use `normalizeSceneSettings` for
 * anything read from disk.
 */
export function sceneSettingsFromProjectFields(fields: SceneProjectFields): SceneSettings {
	return {
		frame: {
			wallpaper: fields.wallpaper,
			backgroundBlur: fields.backgroundBlur,
			padding: fields.padding,
			borderRadius: fields.borderRadius,
			shadowIntensity: fields.shadowIntensity,
			shadow: fields.frameShadow,
			border: fields.frameBorder,
			deviceFrame: fields.deviceFrame,
			colorGrade: fields.colorGrade,
		},
		crop: fields.cropRegion,
		camera: {
			engine: fields.zoomEngine,
			classicMode: fields.zoomClassicMode,
			smoothness: fields.zoomSmoothness,
			connectZooms: fields.connectZooms,
			zoomInDurationMs: fields.zoomInDurationMs,
			zoomOutDurationMs: fields.zoomOutDurationMs,
			springStiffnessMultiplier: fields.cameraSpringStiffnessMultiplier,
			springDampingMultiplier: fields.cameraSpringDampingMultiplier,
			springMassMultiplier: fields.cameraSpringMassMultiplier,
		},
		zoomMotionBlur: {
			amount: fields.zoomMotionBlur,
			tuning: fields.zoomMotionBlurTuning,
		},
		cursor: {
			show: fields.showCursor,
			loop: fields.loopCursor,
			style: fields.cursorStyle,
			size: fields.cursorSize,
			smoothing: fields.cursorSmoothing,
			springStiffnessMultiplier: fields.cursorSpringStiffnessMultiplier,
			springDampingMultiplier: fields.cursorSpringDampingMultiplier,
			springMassMultiplier: fields.cursorSpringMassMultiplier,
			motionBlur: fields.cursorMotionBlur,
			clickEffect: fields.cursorClickEffect,
			clickEffectColor: fields.cursorClickEffectColor,
			clickEffectScale: fields.cursorClickEffectScale,
			clickEffectOpacity: fields.cursorClickEffectOpacity,
			clickEffectDurationMs: fields.cursorClickEffectDurationMs,
			clickBounce: fields.cursorClickBounce,
			clickBounceDuration: fields.cursorClickBounceDuration,
			sway: fields.cursorSway,
			pressShrink: fields.cursorPressShrink,
			hideWhenIdle: fields.cursorHideWhenIdle,
			hideWhenIdleDelayMs: fields.cursorHideWhenIdleDelayMs,
			freezeAtEndSeconds: fields.cursorFreezeAtEndSeconds,
		},
		webcam: fields.webcam,
		keystrokeOverlay: fields.keystrokeOverlay,
	};
}
