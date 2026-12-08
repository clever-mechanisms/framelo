import {
	type CursorRenderConfig,
	DEFAULT_CURSOR_CONFIG,
} from "@/lib/scene/cursor/cursorRenderConfig";
import type { PixiCursorOverlay } from "@/lib/scene/cursor/cursorRenderer";
import type { CursorSettings } from "@/lib/scene/sceneSettings";

/**
 * The cursor layer (a PixiCursorOverlay in the camera container) is the same in the preview
 * and in export; these map the cursor settings onto it.
 */

/** Overlay config for the cursor settings (the style's assets must be preloaded). */
export function getCursorOverlayConfig(cursor: CursorSettings): Partial<CursorRenderConfig> {
	return {
		dotRadius: DEFAULT_CURSOR_CONFIG.dotRadius * cursor.size,
		style: cursor.style,
		smoothingFactor: cursor.smoothing,
		springTuning: {
			stiffnessMultiplier: cursor.springStiffnessMultiplier,
			dampingMultiplier: cursor.springDampingMultiplier,
			massMultiplier: cursor.springMassMultiplier,
		},
		motionBlur: cursor.motionBlur,
		clickEffect: cursor.clickEffect,
		clickEffectColor: cursor.clickEffectColor,
		clickEffectScale: cursor.clickEffectScale,
		clickEffectOpacity: cursor.clickEffectOpacity,
		clickEffectDurationMs: cursor.clickEffectDurationMs,
		clickBounce: cursor.clickBounce,
		clickBounceDuration: cursor.clickBounceDuration,
		sway: cursor.sway,
		pressShrink: cursor.pressShrink,
		hideWhenIdle: cursor.hideWhenIdle,
		hideWhenIdleDelayMs: cursor.hideWhenIdleDelayMs,
	};
}

/** Applies edited cursor settings to a live overlay, except the style (it loads assets). */
export function applyCursorSettings(overlay: PixiCursorOverlay, cursor: CursorSettings): void {
	overlay.setDotRadius(DEFAULT_CURSOR_CONFIG.dotRadius * cursor.size);
	overlay.setSmoothingFactor(cursor.smoothing);
	overlay.setSpringTuning({
		stiffnessMultiplier: cursor.springStiffnessMultiplier,
		dampingMultiplier: cursor.springDampingMultiplier,
		massMultiplier: cursor.springMassMultiplier,
	});
	overlay.setMotionBlur(cursor.motionBlur);
	overlay.setClickEffect(cursor.clickEffect);
	overlay.setClickEffectColor(cursor.clickEffectColor);
	overlay.setClickEffectScale(cursor.clickEffectScale);
	overlay.setClickEffectOpacity(cursor.clickEffectOpacity);
	overlay.setClickEffectDurationMs(cursor.clickEffectDurationMs);
	overlay.setClickBounce(cursor.clickBounce);
	overlay.setClickBounceDuration(cursor.clickBounceDuration);
	overlay.setSway(cursor.sway);
	overlay.setPressShrink(cursor.pressShrink);
	overlay.setHideWhenIdle(cursor.hideWhenIdle, cursor.hideWhenIdleDelayMs);
}
