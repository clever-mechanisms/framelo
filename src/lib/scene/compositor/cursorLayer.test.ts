import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CURSOR_CONFIG } from "@/lib/scene/cursor/cursorRenderConfig";
import type { PixiCursorOverlay } from "@/lib/scene/cursor/cursorRenderer";
import { type CursorSettings, DEFAULT_SCENE_SETTINGS } from "@/lib/scene/sceneSettings";
import { applyCursorSettings, getCursorOverlayConfig } from "./cursorLayer";

const CURSOR: CursorSettings = {
	...DEFAULT_SCENE_SETTINGS.cursor,
	size: 2.2,
	smoothing: 0.3,
	springStiffnessMultiplier: 1.5,
	springDampingMultiplier: 0.8,
	springMassMultiplier: 1.2,
	motionBlur: 0.1,
	clickEffectColor: "#ff00ff",
	pressShrink: true,
	hideWhenIdle: true,
	hideWhenIdleDelayMs: 900,
};

describe("cursor layer", () => {
	it("builds the overlay config from every cursor setting", () => {
		expect(getCursorOverlayConfig(CURSOR)).toEqual({
			dotRadius: DEFAULT_CURSOR_CONFIG.dotRadius * 2.2,
			style: CURSOR.style,
			smoothingFactor: 0.3,
			springTuning: { stiffnessMultiplier: 1.5, dampingMultiplier: 0.8, massMultiplier: 1.2 },
			motionBlur: 0.1,
			clickEffect: CURSOR.clickEffect,
			clickEffectColor: "#ff00ff",
			clickEffectScale: CURSOR.clickEffectScale,
			clickEffectOpacity: CURSOR.clickEffectOpacity,
			clickEffectDurationMs: CURSOR.clickEffectDurationMs,
			clickBounce: CURSOR.clickBounce,
			clickBounceDuration: CURSOR.clickBounceDuration,
			sway: CURSOR.sway,
			pressShrink: true,
			hideWhenIdle: true,
			hideWhenIdleDelayMs: 900,
		});
	});

	it("applies edited settings to a live overlay", () => {
		const calls: Record<string, unknown[]> = {};
		const overlay = new Proxy(
			{},
			{
				get: (_target, name: string) =>
					vi.fn((...args: unknown[]) => {
						calls[name] = args;
					}),
			},
		) as PixiCursorOverlay;

		applyCursorSettings(overlay, CURSOR);

		expect(calls).toEqual({
			setDotRadius: [DEFAULT_CURSOR_CONFIG.dotRadius * 2.2],
			setSmoothingFactor: [0.3],
			setSpringTuning: [
				{ stiffnessMultiplier: 1.5, dampingMultiplier: 0.8, massMultiplier: 1.2 },
			],
			setMotionBlur: [0.1],
			setClickEffect: [CURSOR.clickEffect],
			setClickEffectColor: ["#ff00ff"],
			setClickEffectScale: [CURSOR.clickEffectScale],
			setClickEffectOpacity: [CURSOR.clickEffectOpacity],
			setClickEffectDurationMs: [CURSOR.clickEffectDurationMs],
			setClickBounce: [CURSOR.clickBounce],
			setClickBounceDuration: [CURSOR.clickBounceDuration],
			setSway: [CURSOR.sway],
			setPressShrink: [true],
			setHideWhenIdle: [true, 900],
		});
	});
});
