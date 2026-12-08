import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { ZoomFocus } from "@/lib/scene/model/zoom";
import { interpolateCursorPosition } from "../model/cursorPosition";
import { clampFocusToScale } from "./focusUtils";
import { followOverflow, gimbalHalfSpan } from "./zoomGimbal";

/**
 * Cursor-follow camera.
 *
 * Keeps a persistent camera center while zoomed in. The camera only recenters
 * after the cursor leaves an inner safe zone within the current zoomed view,
 * shifting just enough to bring the cursor back inside that zone.
 */

/** Snap ratio for system/auto zoom regions */
export const SNAP_TO_EDGES_RATIO_AUTO = 0.25;

export interface CursorFollowCameraState {
	/** Whether the state has been initialized with a starting position */
	initialized: boolean;
	previousCursor?: ZoomFocus;
	/** Time of last update in ms (video time, not wall clock) */
	lastTimeMs: number;
	/** Current camera focus while zoomed */
	focusX: number;
	/** Current camera focus while zoomed */
	focusY: number;
	/** Whether the camera was active (zoomed) on the previous frame */
	wasZoomed: boolean;
	/** Whether the zoom reached full strength (≈1) — used to detect zoom-out */
	reachedFullZoom: boolean;
	/** Frozen focus when zooming out (camera holds position) */
	frozenFocusX: number;
	frozenFocusY: number;
}

export interface CursorFollowConfig {
	/**
	 * snapToEdgesRatio — how much of the screen edge pins the camera.
	 * 0.25 for manual zooms, 0.25 for auto/system zooms.
	 */
	snapToEdgesRatio: number;
}

const DEFAULT_CURSOR_FOLLOW_CONFIG: CursorFollowConfig = {
	snapToEdgesRatio: SNAP_TO_EDGES_RATIO_AUTO,
};

export function createCursorFollowCameraState(): CursorFollowCameraState {
	return {
		initialized: false,
		lastTimeMs: 0,
		focusX: 0.5,
		focusY: 0.5,
		wasZoomed: false,
		reachedFullZoom: false,
		frozenFocusX: 0.5,
		frozenFocusY: 0.5,
	};
}

function legacyHalfSpan(
	state: CursorFollowCameraState,
	cursorPos: ZoomFocus,
	timeMs: number,
	zoomScale: number,
	configuredRatio: number,
) {
	const previous = state.previousCursor ?? cursorPos;
	const dt = (timeMs - state.lastTimeMs) / 1000;
	const speed =
		dt > 0 ? Math.hypot(cursorPos.cx - previous.cx, cursorPos.cy - previous.cy) / dt : 0;
	const ratio = Number.isFinite(configuredRatio) ? configuredRatio : SNAP_TO_EDGES_RATIO_AUTO;
	// Preserve the legacy inset control relative to its default while using the new 18% deadzone.
	const halfRatio =
		(0.09 * (0.5 - Math.min(0.49, Math.max(0, ratio)))) / (0.5 - SNAP_TO_EDGES_RATIO_AUTO);
	return gimbalHalfSpan(zoomScale, speed, halfRatio);
}

/**
 * Cursor follow: target focus computation.
 *
 * Computes the desired camera focus point based on a persistent camera center
 * and an inner safe zone. The zoom transition layer handles smooth
 * interpolation toward the returned focus.
 *
 * @returns The target focus point for this frame (normalized 0-1).
 */
export function computeCursorFollowFocus(
	state: CursorFollowCameraState,
	cursorSamples: CursorTelemetryPoint[],
	timeMs: number,
	zoomScale: number,
	zoomStrength: number,
	regionFocus: ZoomFocus,
	config: CursorFollowConfig = DEFAULT_CURSOR_FOLLOW_CONFIG,
): ZoomFocus {
	const clampedRegionFocus = clampFocusToScale(regionFocus, zoomScale);

	// If not zoomed (strength ≈ 0), reset state and return region focus
	if (zoomStrength < 0.01) {
		if (state.wasZoomed) {
			state.wasZoomed = false;
			state.initialized = false;
			state.reachedFullZoom = false;
		}
		return clampedRegionFocus;
	}

	const cursorPos = interpolateCursorPosition(cursorSamples, timeMs);
	if (!cursorPos) {
		if (state.initialized) {
			return { cx: state.focusX, cy: state.focusY };
		}

		return clampedRegionFocus;
	}

	// Track when zoom reaches full strength
	if (zoomStrength >= 0.99) {
		state.reachedFullZoom = true;
	}

	// Zooming out: was fully zoomed but strength is now dropping — freeze camera
	if (state.reachedFullZoom && zoomStrength < 0.99) {
		return { cx: state.frozenFocusX, cy: state.frozenFocusY };
	}

	const timeWentBackwards = state.initialized && timeMs + 0.5 < state.lastTimeMs;

	if (!state.initialized || !state.wasZoomed || timeWentBackwards) {
		const initialFocus = clampedRegionFocus;
		state.previousCursor = cursorPos;
		state.lastTimeMs = timeMs;
		state.initialized = true;
		state.wasZoomed = true;
		state.focusX = initialFocus.cx;
		state.focusY = initialFocus.cy;
		state.frozenFocusX = initialFocus.cx;
		state.frozenFocusY = initialFocus.cy;
		return initialFocus;
	}

	const half = legacyHalfSpan(state, cursorPos, timeMs, zoomScale, config.snapToEdgesRatio);
	state.previousCursor = cursorPos;
	state.lastTimeMs = timeMs;
	const targetFocus = clampFocusToScale(
		followOverflow({ cx: state.focusX, cy: state.focusY }, cursorPos, half),
		zoomScale,
	);

	state.focusX = targetFocus.cx;
	state.focusY = targetFocus.cy;
	state.frozenFocusX = targetFocus.cx;
	state.frozenFocusY = targetFocus.cy;

	return targetFocus;
}
