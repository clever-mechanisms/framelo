import type { ZoomFocus } from "@/lib/scene/model/zoom";
import { clamp } from "@/lib/valueNormalization";

/**
 * `value` clamped to `[min, max]`, with the lower bound winning on an inverted range (a zoom
 * scale below 1 gives min > max), where the shared `clamp` returns `max`.
 */
function clampLowerBoundWins(value: number, min: number, max: number) {
	return Math.max(min, Math.min(max, value));
}

function getFocusBoundsForScale(zoomScale: number) {
	const marginX = 1 / (2 * zoomScale);
	const marginY = 1 / (2 * zoomScale);

	return {
		minX: marginX,
		maxX: 1 - marginX,
		minY: marginY,
		maxY: 1 - marginY,
	};
}

export function clampFocusToScale(focus: ZoomFocus, zoomScale: number): ZoomFocus {
	const baseFocus = {
		cx: clamp(focus.cx, 0, 1),
		cy: clamp(focus.cy, 0, 1),
	};
	const bounds = getFocusBoundsForScale(zoomScale);

	return {
		cx: clampLowerBoundWins(baseFocus.cx, bounds.minX, bounds.maxX),
		cy: clampLowerBoundWins(baseFocus.cy, bounds.minY, bounds.maxY),
	};
}
