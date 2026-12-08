import type { Filter } from "pixi.js";
import { MotionBlurFilter } from "pixi-filters/motion-blur";
import { ZoomBlurFilter } from "@/lib/scene/frame/zoomBlurFilter";

/**
 * The filter chain on the video layer (the container holding the recording, under the
 * cursor): zoom motion blur, then the pixelate/blur annotation masks, then the colour grade.
 * The blurs smear the frame first so the masks cover what is shown; the grade comes last so
 * it maps onto the canvas (see ColorGradePass).
 */

export interface ZoomMotionBlurFilters {
	motionBlur: MotionBlurFilter;
	zoomBlur: ZoomBlurFilter;
}

/** The camera's motion (pan) and zoom (radial) blur filters, at zero strength. */
export function createZoomMotionBlurFilters(): ZoomMotionBlurFilters {
	return {
		zoomBlur: new ZoomBlurFilter({ strength: 0 }),
		motionBlur: new MotionBlurFilter({ velocity: { x: 0, y: 0 }, kernelSize: 5, offset: 0 }),
	};
}

/**
 * The video layer's filters in chain order, or null for none. Pass null for a filter that
 * is off for this frame.
 */
export function buildVideoEffectsFilters(
	motionBlur: Filter | null,
	zoomBlur: Filter | null,
	maskFilters: readonly Filter[],
	colorGrade: Filter | null,
): Filter[] | null {
	const filters: Filter[] = [];
	if (motionBlur) filters.push(motionBlur);
	if (zoomBlur) filters.push(zoomBlur);
	for (const filter of maskFilters) filters.push(filter);
	if (colorGrade) filters.push(colorGrade);
	return filters.length > 0 ? filters : null;
}
