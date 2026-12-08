// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/layers/keyboard.rs
// and crates/project/src/configuration.rs (KeyboardSettings).
/*
 * Keystroke overlay: the keys pressed during a recording, shown on the video the way Cap
 * shows them (a rounded box that fades and bounces in, reveals typed keys as they were
 * pressed, lingers, then fades out). This module is the shared model, free of DOM APIs:
 * per-project settings, the source-to-timeline mapping, the per-frame state and the layout.
 * The preview and the exporter both draw from it (`keystrokeOverlayCanvas.ts`), so they show
 * the same thing at the same time.
 *
 * Keystrokes are recorded on the cursor telemetry (source) clock. They are mapped through the
 * edit (clips, their speed and the parts cut out) onto the timeline first, then grouped there
 * with Cap's rules (`groupKeystrokes`), so fade, linger and grouping are real seconds of the
 * exported video. Keys that start a registered global recording hotkey are never shown.
 */

import {
	type ClipTimingRange,
	getClipSourceEndMs,
	getClipSourceStartMs,
	sortClipRegions,
} from "./clipTiming";
import type { GlobalHotkey } from "./globalHotkeys";
import { groupKeystrokes, type KeystrokeEvent, type KeystrokeGroup } from "./keystrokes";
import { clamp, isFiniteNumber, normalizeHexColor } from "./valueNormalization";

const KEYSTROKE_OVERLAY_POSITIONS = [
	"top-left",
	"top-center",
	"top-right",
	"bottom-left",
	"bottom-center",
	"bottom-right",
] as const;

export type KeystrokeOverlayPosition = (typeof KEYSTROKE_OVERLAY_POSITIONS)[number];

const KEYSTROKE_OVERLAY_FONT_WEIGHTS = [400, 500, 700] as const;
export type KeystrokeOverlayFontWeight = (typeof KEYSTROKE_OVERLAY_FONT_WEIGHTS)[number];

export interface KeystrokeOverlaySettings {
	/** Off by default and in projects saved before the overlay existed. */
	enabled: boolean;
	/** CSS font family; empty uses the caption default. */
	fontFamily: string;
	/** Font size in pixels of a 1080 px tall video. */
	size: number;
	/** `#RRGGBB`. */
	textColor: string;
	/** `#RRGGBB`. */
	backgroundColor: string;
	/** 0 to 100. */
	backgroundOpacity: number;
	position: KeystrokeOverlayPosition;
	fontWeight: KeystrokeOverlayFontWeight;
	fadeDurationMs: number;
	/** How long a group stays after its last key. */
	lingerDurationMs: number;
	/** Presses closer together than this join the same group. */
	groupingThresholdMs: number;
	/** Shortcuts such as ⌘K (Cap's "Show Modifier Keys"). */
	showShortcuts: boolean;
	/** Enter, Tab, arrows and the like as symbols. */
	showSpecialKeys: boolean;
	uppercase: boolean;
}

/** Cap's `KeyboardSettings::default()`, with durations in milliseconds. */
export const DEFAULT_KEYSTROKE_OVERLAY: KeystrokeOverlaySettings = {
	enabled: false,
	fontFamily: "",
	size: 50,
	textColor: "#FFFFFF",
	backgroundColor: "#000000",
	backgroundOpacity: 95,
	position: "bottom-center",
	fontWeight: 400,
	fadeDurationMs: 150,
	lingerDurationMs: 800,
	groupingThresholdMs: 500,
	showShortcuts: true,
	showSpecialKeys: true,
	uppercase: false,
};

/** Slider ranges from Cap's KeyboardTab.tsx. */
export const KEYSTROKE_OVERLAY_LIMITS = {
	size: { min: 12, max: 100 },
	backgroundOpacity: { min: 0, max: 100 },
	fadeDurationMs: { min: 0, max: 500 },
	lingerDurationMs: { min: 0, max: 3000 },
	groupingThresholdMs: { min: 50, max: 1000 },
} as const;

function normalizeRange(
	value: unknown,
	limits: { min: number; max: number },
	fallback: number,
): number {
	return isFiniteNumber(value) ? clamp(value, limits.min, limits.max) : fallback;
}

/** Settings from a project file; anything missing or invalid takes its default (overlay off). */
export function normalizeKeystrokeOverlaySettings(raw: unknown): KeystrokeOverlaySettings {
	const value =
		raw && typeof raw === "object" && !Array.isArray(raw)
			? (raw as Partial<Record<keyof KeystrokeOverlaySettings, unknown>>)
			: {};
	const defaults = DEFAULT_KEYSTROKE_OVERLAY;
	const limits = KEYSTROKE_OVERLAY_LIMITS;
	const bool = (input: unknown, fallback: boolean) =>
		typeof input === "boolean" ? input : fallback;
	return {
		enabled: bool(value.enabled, defaults.enabled),
		fontFamily:
			typeof value.fontFamily === "string" ? value.fontFamily.trim() : defaults.fontFamily,
		size: normalizeRange(value.size, limits.size, defaults.size),
		textColor: normalizeHexColor(value.textColor, defaults.textColor),
		backgroundColor: normalizeHexColor(value.backgroundColor, defaults.backgroundColor),
		backgroundOpacity: normalizeRange(
			value.backgroundOpacity,
			limits.backgroundOpacity,
			defaults.backgroundOpacity,
		),
		position: KEYSTROKE_OVERLAY_POSITIONS.includes(value.position as KeystrokeOverlayPosition)
			? (value.position as KeystrokeOverlayPosition)
			: defaults.position,
		fontWeight: KEYSTROKE_OVERLAY_FONT_WEIGHTS.includes(
			value.fontWeight as KeystrokeOverlayFontWeight,
		)
			? (value.fontWeight as KeystrokeOverlayFontWeight)
			: defaults.fontWeight,
		fadeDurationMs: normalizeRange(
			value.fadeDurationMs,
			limits.fadeDurationMs,
			defaults.fadeDurationMs,
		),
		lingerDurationMs: normalizeRange(
			value.lingerDurationMs,
			limits.lingerDurationMs,
			defaults.lingerDurationMs,
		),
		groupingThresholdMs: normalizeRange(
			value.groupingThresholdMs,
			limits.groupingThresholdMs,
			defaults.groupingThresholdMs,
		),
		showShortcuts: bool(value.showShortcuts, defaults.showShortcuts),
		showSpecialKeys: bool(value.showSpecialKeys, defaults.showSpecialKeys),
		uppercase: bool(value.uppercase, defaults.uppercase),
	};
}

/** What the preview and the exporters draw: the settings and the timeline-time groups. */
export interface KeystrokeOverlayData {
	settings: KeystrokeOverlaySettings;
	segments: KeystrokeGroup[];
}

/**
 * Keystrokes on the timeline: each clip shows the keys pressed in the source range it plays,
 * at its speed; keys in parts that were cut out are dropped. A source range used by two
 * clips shows its keys twice. With no clips the times are unchanged.
 */
export function mapKeystrokesToTimeline(
	events: readonly KeystrokeEvent[],
	clips: readonly ClipTimingRange[],
): KeystrokeEvent[] {
	if (clips.length === 0) return [...events];
	const mapped: KeystrokeEvent[] = [];
	for (const clip of sortClipRegions(clips)) {
		const sourceStart = getClipSourceStartMs(clip);
		const sourceEnd = getClipSourceEndMs(clip);
		const speed = Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
		for (const event of events) {
			if (event.timeMs < sourceStart || event.timeMs >= sourceEnd) continue;
			const timeMs = clip.startMs + (event.timeMs - sourceStart) / speed;
			// A clip's last source millisecond can round past its timeline end.
			if (timeMs >= clip.endMs) continue;
			mapped.push({ ...event, timeMs });
		}
	}
	// Stable, so same-time events keep their recorded order.
	return mapped.sort((a, b) => a.timeMs - b.timeMs);
}

/** Whether a key press is one of the registered global hotkeys (exact modifiers). */
export function isGlobalHotkeyPress(
	event: KeystrokeEvent,
	hotkeys: readonly GlobalHotkey[],
): boolean {
	if (event.type !== "down") return false;
	return hotkeys.some(
		(hotkey) =>
			hotkey.code === event.code &&
			!!hotkey.meta === event.modifiers.includes("meta") &&
			!!hotkey.ctrl === event.modifiers.includes("ctrl") &&
			!!hotkey.alt === event.modifiers.includes("alt") &&
			!!hotkey.shift === event.modifiers.includes("shift"),
	);
}

/**
 * The overlay's groups on the timeline: recorded keys minus global hotkey presses, mapped
 * through the clips, grouped with the project's timing and filters.
 */
export function buildKeystrokeOverlaySegments(
	events: readonly KeystrokeEvent[],
	options: {
		clips: readonly ClipTimingRange[];
		settings: KeystrokeOverlaySettings;
		hotkeys?: readonly GlobalHotkey[];
	},
): KeystrokeGroup[] {
	const hotkeys = options.hotkeys ?? [];
	const kept =
		hotkeys.length > 0
			? events.filter((event) => !isGlobalHotkeyPress(event, hotkeys))
			: events;
	return groupKeystrokes(mapKeystrokesToTimeline(kept, options.clips), {
		groupingThresholdMs: options.settings.groupingThresholdMs,
		lingerMs: options.settings.lingerDurationMs,
		showShortcuts: options.settings.showShortcuts,
		showSpecialKeys: options.settings.showSpecialKeys,
	});
}

/**
 * What the preview and the exporters draw, or null when the overlay is off or nothing would
 * show. Null keeps every path exactly as it renders without the overlay (projects saved
 * before it existed load with it off) and lets the native exporter run.
 */
export function buildKeystrokeOverlayData(
	events: readonly KeystrokeEvent[],
	options: {
		clips: readonly ClipTimingRange[];
		settings: KeystrokeOverlaySettings;
		hotkeys?: readonly GlobalHotkey[];
	},
): KeystrokeOverlayData | null {
	if (!options.settings.enabled || events.length === 0) return null;
	const segments = buildKeystrokeOverlaySegments(events, options);
	return segments.length > 0 ? { settings: options.settings, segments } : null;
}

// --- Per-frame state (keyboard.rs: find_active_keyboard_segment, build_visible_text,
// calculate_fade, calculate_keyboard_bounce) ---

/** Cap's constants, in pixels of a 1080 px tall video (Cap uses output pixels). */
const KEYSTROKE_BOUNCE_OFFSET_PX = 6;
const KEYSTROKE_MIN_OVERLAY_GAP_PX = 15;
const KEYSTROKE_REFERENCE_HEIGHT = 1080;

/**
 * The group to show: the latest one that has started and not ended, else the latest one still
 * fading out, so new typing is never hidden by the previous word's linger.
 */
export function findActiveKeystrokeSegment(
	segments: readonly KeystrokeGroup[],
	timeMs: number,
	fadeDurationMs: number,
): KeystrokeGroup | null {
	let active: KeystrokeGroup | null = null;
	for (const segment of segments) {
		if (timeMs >= segment.startMs && timeMs < segment.endMs) {
			if (!active || segment.startMs > active.startMs) active = segment;
		}
	}
	if (active) return active;
	let fading: KeystrokeGroup | null = null;
	for (const segment of segments) {
		if (timeMs >= segment.endMs && timeMs < segment.endMs + fadeDurationMs) {
			if (!fading || segment.endMs > fading.endMs) fading = segment;
		}
	}
	return fading;
}

/** The text typed so far: each key appears when it was pressed (a combo appears whole). */
export function buildVisibleKeystrokeText(segment: KeystrokeGroup, timeMs: number): string {
	if (segment.keys.length === 0) return segment.text;
	const offsetMs = timeMs - segment.startMs;
	const chars = Array.from(segment.text);
	if (segment.keys.length !== chars.length) {
		return segment.keys.some((key) => offsetMs >= key.offsetMs) ? segment.text : "";
	}
	let visible = "";
	segment.keys.forEach((key, index) => {
		if (offsetMs >= key.offsetMs) visible += chars[index];
	});
	if (visible.length === 0 && chars.length > 0) visible = chars[0];
	return visible;
}

/** Fade in from the start, hold until the end, fade out after it. */
export function keystrokeFade(
	timeMs: number,
	startMs: number,
	endMs: number,
	fadeDurationMs: number,
): number {
	if (fadeDurationMs <= 0) return timeMs >= startMs && timeMs < endMs ? 1 : 0;
	const fadeIn = clamp((timeMs - startMs) / fadeDurationMs, 0, 1);
	const toEnd = endMs - timeMs;
	const fadeOut = toEnd >= 0 ? 1 : clamp(1 - -toEnd / fadeDurationMs, 0, 1);
	return Math.min(fadeIn, fadeOut);
}

/**
 * Vertical bounce in reference pixels: rises from -6 while fading in, sinks toward +6 over
 * the last fade duration before the end.
 */
export function keystrokeBounce(
	timeMs: number,
	startMs: number,
	endMs: number,
	fadeDurationMs: number,
): number {
	if (fadeDurationMs <= 0) return 0;
	const fadeInProgress = clamp((timeMs - startMs) / fadeDurationMs, 0, 1);
	const fadeOutProgress = clamp((endMs - timeMs) / fadeDurationMs, 0, 1);
	if (fadeInProgress < 1) {
		const ease = 1 - fadeInProgress;
		return -(ease * ease) * KEYSTROKE_BOUNCE_OFFSET_PX;
	}
	if (fadeOutProgress < 1) {
		const ease = 1 - fadeOutProgress;
		return ease * ease * KEYSTROKE_BOUNCE_OFFSET_PX;
	}
	return 0;
}

export interface KeystrokeOverlayFrame {
	text: string;
	/** 0 to 1, for the box and the text alike. */
	opacity: number;
	/** In reference pixels (scale by height / 1080). */
	bounce: number;
}

/** What the overlay shows at a timeline time, or null when nothing is visible. */
export function resolveKeystrokeOverlayFrame(
	data: KeystrokeOverlayData,
	timeMs: number,
): KeystrokeOverlayFrame | null {
	const { settings, segments } = data;
	if (!settings.enabled || segments.length === 0) return null;
	const segment = findActiveKeystrokeSegment(segments, timeMs, settings.fadeDurationMs);
	if (!segment) return null;
	const raw = buildVisibleKeystrokeText(segment, timeMs);
	if (raw.length === 0) return null;
	const opacity = keystrokeFade(timeMs, segment.startMs, segment.endMs, settings.fadeDurationMs);
	if (opacity <= 0) return null;
	return {
		text: settings.uppercase ? raw.toUpperCase() : raw,
		opacity,
		bounce: keystrokeBounce(timeMs, segment.startMs, segment.endMs, settings.fadeDurationMs),
	};
}

// --- Layout (keyboard.rs: prepare, resolve_background_top) ---

export interface OverlayRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface KeystrokeOverlayLayout {
	box: OverlayRect;
	fontSize: number;
	padding: number;
	radius: number;
	lineHeight: number;
	lines: string[];
}

export function getKeystrokeFontSize(settings: KeystrokeOverlaySettings, frameHeight: number) {
	return settings.size * (frameHeight / KEYSTROKE_REFERENCE_HEIGHT);
}

function verticalFactor(position: KeystrokeOverlayPosition) {
	return position.startsWith("top-") ? 0.08 : 0.85;
}

/** Breaks text into lines no wider than `maxWidth` (typed text has no spaces to break at). */
export function wrapKeystrokeText(
	text: string,
	maxWidth: number,
	measureText: (text: string) => number,
): { lines: string[]; width: number } {
	const lines: string[] = [];
	let line = "";
	for (const char of Array.from(text)) {
		const next = line + char;
		if (line.length > 0 && measureText(next) > maxWidth) {
			lines.push(line);
			line = char;
		} else {
			line = next;
		}
	}
	if (line.length > 0 || lines.length === 0) lines.push(line);
	return { lines, width: Math.max(0, ...lines.map((entry) => measureText(entry))) };
}

/**
 * Moves the box off the caption box when they share a lane: above it for bottom positions
 * (below when there is no room), keeping Cap's minimum gap. Framelo's captions sit at the
 * bottom center; unlike Cap, a bottom-left or bottom-right box also moves when the caption
 * box reaches under it, since Framelo captions can be almost as wide as the video.
 */
export function avoidCaptionBox(
	top: number,
	box: { x: number; width: number; height: number },
	frameHeight: number,
	position: KeystrokeOverlayPosition,
	caption: OverlayRect | null,
): number {
	const maxTop = Math.max(0, frameHeight - box.height);
	if (!caption || !position.startsWith("bottom-")) return top;
	const overlapsHorizontally = box.x < caption.x + caption.width && box.x + box.width > caption.x;
	if (!overlapsHorizontally) return top;
	const gap = KEYSTROKE_MIN_OVERLAY_GAP_PX * (frameHeight / KEYSTROKE_REFERENCE_HEIGHT);
	const captionTop = caption.y;
	const captionBottom = caption.y + caption.height;
	if (top + box.height + gap <= captionTop || top >= captionBottom + gap) {
		return clamp(top, 0, maxTop);
	}
	const above = captionTop - gap - box.height;
	const below = captionBottom + gap;
	return clamp(pickCaptionFreeTop(above, below, top, maxTop), 0, maxTop);
}

/** Above the caption when it fits, else below it, else where the box already was. */
function pickCaptionFreeTop(above: number, below: number, top: number, maxTop: number): number {
	if (above >= 0) return above;
	if (below <= maxTop) return below;
	return top;
}

/** Left edge of the box for the position's horizontal anchor. */
function horizontalLeft(
	position: KeystrokeOverlayPosition,
	width: number,
	margin: number,
	boxWidth: number,
): number {
	if (position.endsWith("-left")) return margin;
	if (position.endsWith("-right")) return Math.max(0, width - margin - boxWidth);
	return Math.max(0, (width - boxWidth) / 2);
}

/** Where the box goes for this frame, from the measured text. */
export function layoutKeystrokeOverlay(input: {
	settings: KeystrokeOverlaySettings;
	frame: KeystrokeOverlayFrame;
	frameWidth: number;
	frameHeight: number;
	measureText: (text: string) => number;
	captionRect?: OverlayRect | null;
}): KeystrokeOverlayLayout {
	const { settings, frame, frameWidth: width, frameHeight: height } = input;
	const margin = width * 0.05;
	const fontSize = getKeystrokeFontSize(settings, height);
	const lineHeight = fontSize * 1.2;
	const availableWidth = Math.max(width - margin * 2, 1);
	const wrapWidth = Math.max(width - margin * 2, fontSize);
	const wrapped = wrapKeystrokeText(frame.text, wrapWidth, input.measureText);
	const padding = fontSize * 0.45;
	const textWidth = Math.min(wrapped.width || fontSize, availableWidth);
	const textHeight = wrapped.lines.length * lineHeight;
	const boxWidth = Math.max(1, Math.min(textWidth + padding * 2, availableWidth));
	const boxHeight = Math.max(1, Math.min(textHeight + padding * 2, height));
	const left = horizontalLeft(settings.position, width, margin, boxWidth);
	const maxTop = Math.max(0, height - boxHeight);
	const baseTop = clamp(height * verticalFactor(settings.position) - boxHeight / 2, 0, maxTop);
	const bounce = frame.bounce * (height / KEYSTROKE_REFERENCE_HEIGHT);
	const top = avoidCaptionBox(
		clamp(baseTop + bounce, 0, maxTop),
		{ x: left, width: boxWidth, height: boxHeight },
		height,
		settings.position,
		input.captionRect ?? null,
	);
	return {
		box: { x: left, y: top, width: boxWidth, height: boxHeight },
		fontSize,
		padding,
		radius: Math.min(fontSize * 0.5, boxWidth / 2, boxHeight / 2),
		lineHeight,
		lines: wrapped.lines,
	};
}
