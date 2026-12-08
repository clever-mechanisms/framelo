import type { CursorTelemetryPoint as IpcCursorTelemetryPoint } from "../../../../shared/ipc/types";

/** A recorded cursor sample, plus fields the editor adds while preparing playback. */
export interface CursorTelemetryPoint extends IpcCursorTelemetryPoint {
	/**
	 * Set by the end freeze on the samples it holds still: the source time the freeze
	 * starts at, where the smoothed cursor stops (see cursorVisibility.ts).
	 */
	freezeStartMs?: number;
}

export type CursorStyle =
	| "macos"
	| "tahoe"
	| "tahoe-inverted"
	| "windows11"
	| "dot"
	| "figma"
	| (string & {});
export const DEFAULT_CURSOR_STYLE: CursorStyle = "tahoe";

export type CursorClickEffectStyle = "none" | "spotlight" | "ripple" | "echo";
export const DEFAULT_CURSOR_CLICK_EFFECT: CursorClickEffectStyle = "none";
export const DEFAULT_CURSOR_CLICK_EFFECT_COLOR = "#2563EB";
export const DEFAULT_CURSOR_CLICK_EFFECT_SCALE = 1;
export const DEFAULT_CURSOR_CLICK_EFFECT_OPACITY = 1;
export const DEFAULT_CURSOR_CLICK_EFFECT_DURATION_MS = 600;

export function normalizeCursorClickEffectStyle(
	value: unknown,
	fallback: CursorClickEffectStyle = DEFAULT_CURSOR_CLICK_EFFECT,
): CursorClickEffectStyle {
	if (value === "burst") {
		return "echo";
	}

	return value === "none" || value === "spotlight" || value === "ripple" || value === "echo"
		? value
		: fallback;
}

export function normalizeCursorClickEffectColor(
	value: unknown,
	fallback: string = DEFAULT_CURSOR_CLICK_EFFECT_COLOR,
): string {
	if (typeof value !== "string") {
		return fallback;
	}

	const trimmed = value.trim();
	if (!/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(trimmed)) {
		return fallback;
	}

	if (trimmed.length === 4) {
		const [red, green, blue] = trimmed.slice(1).split("");
		return `#${red}${red}${green}${green}${blue}${blue}`.toUpperCase();
	}

	return trimmed.toUpperCase();
}

export const DEFAULT_CURSOR_SIZE = 3;
export const DEFAULT_CURSOR_SMOOTHING = 0.67;
export const DEFAULT_CURSOR_MOTION_BLUR = 0.6;
export const DEFAULT_CURSOR_CLICK_BOUNCE = 2;
export const DEFAULT_CURSOR_CLICK_BOUNCE_DURATION = 350;
export const DEFAULT_CURSOR_SWAY = 0.4;
