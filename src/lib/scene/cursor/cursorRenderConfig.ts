import {
	type CursorClickEffectStyle,
	type CursorStyle,
	DEFAULT_CURSOR_CLICK_BOUNCE_DURATION,
	DEFAULT_CURSOR_CLICK_EFFECT,
	DEFAULT_CURSOR_CLICK_EFFECT_COLOR,
	DEFAULT_CURSOR_CLICK_EFFECT_DURATION_MS,
	DEFAULT_CURSOR_CLICK_EFFECT_OPACITY,
	DEFAULT_CURSOR_CLICK_EFFECT_SCALE,
	DEFAULT_CURSOR_STYLE,
} from "@/lib/scene/model/cursor";
import type { CursorSpringTuning } from "../camera/motionSmoothing";
import {
	DEFAULT_CURSOR_HIDE_WHEN_IDLE,
	DEFAULT_CURSOR_HIDE_WHEN_IDLE_DELAY_MS,
	DEFAULT_CURSOR_PRESS_SHRINK,
} from "./cursorVisibility";

/**
 * Configuration for cursor rendering.
 */
export interface CursorRenderConfig {
	/** Base cursor height in pixels (at reference width of 1920px) */
	dotRadius: number;
	/** Minimum viewport scale applied to cursor sizing. */
	minViewportScale: number;
	/** Cursor fill color (hex number for PixiJS) */
	dotColor: number;
	/** Cursor opacity (0–1) */
	dotAlpha: number;
	/** Unused, kept for interface compatibility */
	trailLength: number;
	/** Smoothing factor for cursor interpolation (0–1, lower = smoother/slower) */
	smoothingFactor: number;
	/** Optional multipliers applied on top of the derived cursor spring config. */
	springTuning: CursorSpringTuning;
	/** Directional cursor motion blur amount. */
	motionBlur: number;
	/** Click bounce multiplier. */
	clickBounce: number;
	/** Click bounce duration in milliseconds. */
	clickBounceDuration: number;
	/** Click effect graphics rendered around the pointer. */
	clickEffect: CursorClickEffectStyle;
	/** Click effect base color. */
	clickEffectColor: string;
	/** Click effect size multiplier. */
	clickEffectScale: number;
	/** Click effect opacity multiplier. */
	clickEffectOpacity: number;
	/** Click effect duration in milliseconds. */
	clickEffectDurationMs: number;
	/** Cursor sway multiplier. */
	sway: number;
	/** Cursor visual style. */
	style: CursorStyle;
	/** Shrink the cursor just before each mouse-down and while the button is held. */
	pressShrink: boolean;
	/** Fade the cursor out while it rests. */
	hideWhenIdle: boolean;
	/** Rest time before the idle fade starts, in milliseconds. */
	hideWhenIdleDelayMs: number;
}

const MIN_CURSOR_VIEWPORT_SCALE = 0;

export const DEFAULT_CURSOR_CONFIG: CursorRenderConfig = {
	dotRadius: 28,
	minViewportScale: MIN_CURSOR_VIEWPORT_SCALE,
	dotColor: 0xffffff,
	dotAlpha: 0.95,
	trailLength: 0,
	smoothingFactor: 0.18,
	springTuning: {
		stiffnessMultiplier: 1,
		dampingMultiplier: 1,
		massMultiplier: 1,
	},
	motionBlur: 0,
	clickBounce: 1,
	clickBounceDuration: DEFAULT_CURSOR_CLICK_BOUNCE_DURATION,
	clickEffect: DEFAULT_CURSOR_CLICK_EFFECT,
	clickEffectColor: DEFAULT_CURSOR_CLICK_EFFECT_COLOR,
	clickEffectScale: DEFAULT_CURSOR_CLICK_EFFECT_SCALE,
	clickEffectOpacity: DEFAULT_CURSOR_CLICK_EFFECT_OPACITY,
	clickEffectDurationMs: DEFAULT_CURSOR_CLICK_EFFECT_DURATION_MS,
	sway: 0,
	style: DEFAULT_CURSOR_STYLE,
	pressShrink: DEFAULT_CURSOR_PRESS_SHRINK,
	hideWhenIdle: DEFAULT_CURSOR_HIDE_WHEN_IDLE,
	hideWhenIdleDelayMs: DEFAULT_CURSOR_HIDE_WHEN_IDLE_DELAY_MS,
};
