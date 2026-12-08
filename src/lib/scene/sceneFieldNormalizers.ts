/**
 * Field normalizers behind `normalizeSceneSettings`: each reads one on-disk value (flat project
 * keys, legacy ones included) and repairs it with clamps, enum checks and defaults.
 */

import { type CursorStyle, DEFAULT_CURSOR_STYLE } from "@/lib/scene/model/cursor";
import {
	ADVANCED_VERTICAL_PADDING_MAX,
	type CropRegion,
	DEFAULT_CROP_REGION,
	DEFAULT_PADDING,
	type Padding,
} from "@/lib/scene/model/framing";
import {
	DEFAULT_WEBCAM_MARGIN,
	DEFAULT_WEBCAM_OVERLAY,
	DEFAULT_WEBCAM_POSITION_PRESET,
	DEFAULT_WEBCAM_POSITION_X,
	DEFAULT_WEBCAM_POSITION_Y,
	DEFAULT_WEBCAM_REACT_TO_ZOOM,
	DEFAULT_WEBCAM_ROUNDNESS,
	DEFAULT_WEBCAM_SHADOW,
	DEFAULT_WEBCAM_SIZE,
	DEFAULT_WEBCAM_TIME_OFFSET_MS,
	type WebcamOverlaySettings,
} from "@/lib/scene/model/webcam";
import {
	DEFAULT_ZOOM_MOTION_BLUR,
	DEFAULT_ZOOM_MOTION_BLUR_TUNING,
	type ZoomMotionBlurTuning,
} from "@/lib/scene/model/zoom";
import {
	convertLegacyWebcamRadiusToRoundness,
	normalizeWebcamCropRegion,
} from "@/lib/scene/webcam/webcamOverlay";

import { booleanOr, clamp, clampedOr, isFiniteNumber } from "@/lib/valueNormalization";
export type RawRecord = Record<string, unknown>;

export function normalizeZoomMotionBlurTuning(value: unknown): ZoomMotionBlurTuning {
	const raw = (value && typeof value === "object" ? value : {}) as RawRecord;
	const fallback = DEFAULT_ZOOM_MOTION_BLUR_TUNING;
	return {
		panVelocityThreshold: clampedOr(
			raw.panVelocityThreshold,
			0,
			240,
			fallback.panVelocityThreshold,
		),
		zoomVelocityThreshold: clampedOr(
			raw.zoomVelocityThreshold,
			0,
			0.4,
			fallback.zoomVelocityThreshold,
		),
		maxDirectionalBlurPx: clampedOr(
			raw.maxDirectionalBlurPx,
			0,
			96,
			fallback.maxDirectionalBlurPx,
		),
		maxRadialBlurStrength: clampedOr(
			raw.maxRadialBlurStrength,
			0,
			1.5,
			fallback.maxRadialBlurStrength,
		),
		panResponsePerSecond: clampedOr(
			raw.panResponsePerSecond,
			1,
			30,
			fallback.panResponsePerSecond,
		),
		zoomResponsePerSecond: clampedOr(
			raw.zoomResponsePerSecond,
			1,
			30,
			fallback.zoomResponsePerSecond,
		),
		zoomSafeZoneRadiusPx: clampedOr(
			raw.zoomSafeZoneRadiusPx,
			0,
			80,
			fallback.zoomSafeZoneRadiusPx,
		),
	};
}

export function normalizePadding(value: unknown): Padding {
	if (value && typeof value === "object") {
		const p = value as RawRecord;
		const linked = typeof p.linked === "boolean" ? p.linked : true;
		const verticalMax = linked ? 100 : ADVANCED_VERTICAL_PADDING_MAX;
		const top = clampedOr(p.top, 0, verticalMax, DEFAULT_PADDING.top);
		if (linked) {
			return { top, bottom: top, left: top, right: top, linked: true };
		}
		return {
			top,
			bottom: clampedOr(p.bottom, 0, verticalMax, DEFAULT_PADDING.bottom),
			left: clampedOr(p.left, 0, 100, DEFAULT_PADDING.left),
			right: clampedOr(p.right, 0, 100, DEFAULT_PADDING.right),
			linked: false,
		};
	}
	if (isFiniteNumber(value)) {
		const val = clamp(value, 0, 100);
		return { top: val, bottom: val, left: val, right: val, linked: true };
	}
	return { ...DEFAULT_PADDING };
}

export function normalizeCropRegion(value: unknown): CropRegion {
	const raw = (value && typeof value === "object" ? value : {}) as RawRecord;
	const x = clamp(isFiniteNumber(raw.x) ? raw.x : DEFAULT_CROP_REGION.x, 0, 1);
	const y = clamp(isFiniteNumber(raw.y) ? raw.y : DEFAULT_CROP_REGION.y, 0, 1);
	const width = clamp(
		isFiniteNumber(raw.width) ? raw.width : DEFAULT_CROP_REGION.width,
		0.01,
		1 - x,
	);
	const height = clamp(
		isFiniteNumber(raw.height) ? raw.height : DEFAULT_CROP_REGION.height,
		0.01,
		1 - y,
	);
	return { x, y, width, height };
}

export function normalizeCursorStyle(value: unknown): CursorStyle {
	if (typeof value !== "string" || value.trim().length === 0) return DEFAULT_CURSOR_STYLE;
	// "mono" was renamed; any other non-empty string is kept as stored.
	return value === "mono" ? "tahoe-inverted" : (value as CursorStyle);
}

function isWebcamCorner(value: unknown): value is WebcamOverlaySettings["corner"] {
	return (
		value === "top-left" ||
		value === "top-right" ||
		value === "bottom-left" ||
		value === "bottom-right"
	);
}

function isWebcamPositionPreset(value: unknown): value is WebcamOverlaySettings["positionPreset"] {
	return (
		isWebcamCorner(value) ||
		value === "top-center" ||
		value === "center-left" ||
		value === "center" ||
		value === "center-right" ||
		value === "bottom-center" ||
		value === "custom"
	);
}

function normalizeWebcamVisibleRanges(
	value: unknown,
): Array<{ startMs: number; endMs: number }> | undefined {
	if (!Array.isArray(value)) return undefined;
	return (value as Array<{ startMs: unknown; endMs: unknown } | null>)
		.filter(
			(range): range is { startMs: number; endMs: number } =>
				isFiniteNumber(range?.startMs) &&
				isFiniteNumber(range?.endMs) &&
				range.startMs >= 0 &&
				range.endMs > range.startMs,
		)
		.map(({ startMs, endMs }) => ({ startMs, endMs }));
}

/** The position preset, else the legacy `corner` field, else the default. */
function normalizeWebcamPositionPreset(webcam: RawRecord): WebcamOverlaySettings["positionPreset"] {
	if (isWebcamPositionPreset(webcam.positionPreset)) return webcam.positionPreset;
	if (isWebcamCorner(webcam.corner)) return webcam.corner;
	return DEFAULT_WEBCAM_POSITION_PRESET;
}

/** `reactToZoom`, else whether the legacy `zoomScaleEffect` was on, else the default. */
function normalizeWebcamReactToZoom(webcam: RawRecord): boolean {
	if (typeof webcam.reactToZoom === "boolean") return webcam.reactToZoom;
	if (isFiniteNumber(webcam.zoomScaleEffect)) return webcam.zoomScaleEffect > 0;
	return DEFAULT_WEBCAM_REACT_TO_ZOOM;
}

/** A legacy webcam dimension: the field, else the legacy `size`, else the default size. */
function legacyWebcamDimension(value: unknown, size: unknown): number {
	if (isFiniteNumber(value)) return value;
	if (isFiniteNumber(size)) return size;
	return DEFAULT_WEBCAM_SIZE;
}

/** `roundness`, else the legacy pixel `cornerRadius` converted, else the default. */
function normalizeWebcamRoundness(webcam: RawRecord): number {
	if (isFiniteNumber(webcam.roundness)) return clamp(webcam.roundness, 0, 100);
	if (!isFiniteNumber(webcam.cornerRadius)) return DEFAULT_WEBCAM_ROUNDNESS;
	return convertLegacyWebcamRadiusToRoundness(
		webcam.cornerRadius,
		legacyWebcamDimension(webcam.width, webcam.size),
		legacyWebcamDimension(webcam.height, webcam.size),
	);
}

export function normalizeWebcam(value: unknown): WebcamOverlaySettings {
	const webcam = (value && typeof value === "object" ? value : {}) as RawRecord;
	const size = webcam.size;
	const sizeOr = (fallback: number) => (isFiniteNumber(size) ? clamp(size, 10, 100) : fallback);
	return {
		visibleRanges: normalizeWebcamVisibleRanges(webcam.visibleRanges),
		enabled: booleanOr(webcam.enabled, DEFAULT_WEBCAM_OVERLAY.enabled),
		sourcePath: typeof webcam.sourcePath === "string" ? webcam.sourcePath : null,
		mirror: booleanOr(webcam.mirror, DEFAULT_WEBCAM_OVERLAY.mirror),
		cropRegion: normalizeWebcamCropRegion(webcam.cropRegion as CropRegion | undefined),
		positionPreset: normalizeWebcamPositionPreset(webcam),
		positionX: clampedOr(webcam.positionX, 0, 1, DEFAULT_WEBCAM_POSITION_X),
		positionY: clampedOr(webcam.positionY, 0, 1, DEFAULT_WEBCAM_POSITION_Y),
		corner: isWebcamCorner(webcam.corner) ? webcam.corner : DEFAULT_WEBCAM_OVERLAY.corner,
		size: sizeOr(DEFAULT_WEBCAM_SIZE),
		width: clampedOr(webcam.width, 10, 100, sizeOr(DEFAULT_WEBCAM_SIZE)),
		height: clampedOr(webcam.height, 10, 100, sizeOr(DEFAULT_WEBCAM_SIZE)),
		reactToZoom: normalizeWebcamReactToZoom(webcam),
		roundness: normalizeWebcamRoundness(webcam),
		shadow: clampedOr(webcam.shadow, 0, 1, DEFAULT_WEBCAM_SHADOW),
		timeOffsetMs: isFiniteNumber(webcam.timeOffsetMs)
			? Math.round(webcam.timeOffsetMs)
			: DEFAULT_WEBCAM_TIME_OFFSET_MS,
		margin: clampedOr(webcam.margin, 0, 96, DEFAULT_WEBCAM_MARGIN),
	};
}

/** `backgroundBlur`, else the legacy `showBlur` flag as 2 (on) or 0. */
export function normalizeBackgroundBlur(editor: RawRecord): number {
	if (isFiniteNumber(editor.backgroundBlur)) return clamp(editor.backgroundBlur, 0, 8);
	return editor.showBlur ? 2 : 0;
}

/** `zoomMotionBlur`, else the legacy `motionBlurEnabled` flag as 0.35, else the default. */
export function normalizeZoomMotionBlurAmount(editor: RawRecord): number {
	if (isFiniteNumber(editor.zoomMotionBlur)) return clamp(editor.zoomMotionBlur, 0, 2);
	return editor.motionBlurEnabled ? 0.35 : DEFAULT_ZOOM_MOTION_BLUR;
}
