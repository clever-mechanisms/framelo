// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/text.rs
// Enter/exit sampling of animated text. Every value is a pure function of the
// playhead time, so scrubbing the preview and exporting a frame agree exactly.

import {
	TEXT_ANIMATIONS,
	type TextAnimation,
	type TextAnimationSpec,
} from "@/lib/scene/model/textFxTypes";

export { TEXT_ANIMATIONS, type TextAnimation, type TextAnimationSpec };

export function isTextAnimation(value: unknown): value is TextAnimation {
	return typeof value === "string" && (TEXT_ANIMATIONS as readonly string[]).includes(value);
}

export const POP_MIN_SCALE = 0.8;
export const ZOOM_MAX_SCALE = 1.35;
const BOUNCE_TRAVEL = 1.25;
/** Extra tracking at the start of a `tracking` reveal, in em. */
export const TRACKING_TRAVEL_EM = 0.35;
/** Slides travel half the font size. */
const SLIDE_TRAVEL_EM = 0.5;
/** Every stagger unit opens over the same share of the edge. */
export const STAGGER_WINDOW = 0.55;

export function easeOutCubic(t: number): number {
	const clamped = Math.min(Math.max(t, 0), 1);
	return 1 - (1 - clamped) ** 3;
}

export function easeOutBack(t: number): number {
	const clamped = Math.min(Math.max(t, 0), 1);
	const c1 = 1.70158;
	const c3 = c1 + 1;
	const p = clamped - 1;
	return 1 + c3 * p * p * p + c1 * p * p;
}

/** One edge of a per-word / per-letter reveal; `progress` runs 0 → 1 toward fully visible. */
export interface StaggerEdge {
	byWord: boolean;
	progress: number;
}

/**
 * Every unit gets the same-length window; unit `i` of `n` opens its window at
 * `i / n` of the remaining span so the last unit finishes exactly at 1.
 */
export function staggerAlpha(edge: StaggerEdge, unit: number, units: number): number {
	if (edge.progress >= 1 || units === 0) return 1;
	const start = (unit / units) * (1 - STAGGER_WINDOW);
	return easeOutCubic((edge.progress - start) / STAGGER_WINDOW);
}

interface AnimationSample {
	alpha: number;
	offsetX: number;
	offsetY: number;
	scale: number;
	/** Fraction of characters visible (typewriter); 1 for other styles. */
	reveal: number;
	/** Fraction of the width visible (wipe); 1 for other styles. */
	wipe: number;
	/** Extra letter spacing in em (tracking); 0 for other styles. */
	tracking: number;
	stagger: StaggerEdge | null;
}

const REST: AnimationSample = {
	alpha: 1,
	offsetX: 0,
	offsetY: 0,
	scale: 1,
	reveal: 1,
	wipe: 1,
	tracking: 0,
	stagger: null,
};

/**
 * `progress` runs 0 → 1 toward fully visible for both edges. `direction` is +1
 * entering and -1 exiting so slides continue through the resting position
 * (enter from below, exit above) instead of retracing themselves.
 */
function sampleAnimation(
	style: TextAnimation,
	progress: number,
	direction: number,
	slidePx: number,
): AnimationSample {
	if (progress >= 1) return REST;
	const eased = easeOutCubic(progress);
	switch (style) {
		case "none":
			return REST;
		case "fade":
			return { ...REST, alpha: eased };
		case "slideUp":
			return { ...REST, alpha: eased, offsetY: direction * (1 - eased) * slidePx };
		case "slideDown":
			return { ...REST, alpha: eased, offsetY: -direction * (1 - eased) * slidePx };
		case "slideLeft":
			return { ...REST, alpha: eased, offsetX: direction * (1 - eased) * slidePx };
		case "slideRight":
			return { ...REST, alpha: eased, offsetX: -direction * (1 - eased) * slidePx };
		case "pop":
			return {
				...REST,
				alpha: eased,
				scale: POP_MIN_SCALE + (1 - POP_MIN_SCALE) * easeOutBack(progress),
			};
		case "zoom":
			return { ...REST, alpha: eased, scale: ZOOM_MAX_SCALE - (ZOOM_MAX_SCALE - 1) * eased };
		case "bounce":
			return {
				...REST,
				alpha: eased,
				offsetY: direction * (1 - easeOutBack(progress)) * slidePx * BOUNCE_TRAVEL,
			};
		case "wipe":
			return { ...REST, wipe: eased };
		case "words":
			return { ...REST, stagger: { byWord: true, progress } };
		case "letters":
			return { ...REST, stagger: { byWord: false, progress } };
		case "tracking":
			return { ...REST, alpha: eased, tracking: (1 - eased) * TRACKING_TRAVEL_EM };
		case "typewriter":
			return { ...REST, reveal: progress };
	}
}

/** Elapsed share of an edge; a zero-length edge is always complete. */
export function edgeProgress(elapsedSeconds: number, durationSeconds: number): number {
	if (durationSeconds > 0) return Math.min(Math.max(elapsedSeconds / durationSeconds, 0), 1);
	return 1;
}

/** The whole block's animation state at one instant. */
export interface TextAnimationFrame {
	opacity: number;
	offsetX: number;
	offsetY: number;
	scale: number;
	reveal: number;
	wipe: number;
	/** Extra letter spacing, in em. */
	trackingEm: number;
	staggerIn: StaggerEdge | null;
	staggerOut: StaggerEdge | null;
}

export const REST_TEXT_FRAME: TextAnimationFrame = {
	opacity: 1,
	offsetX: 0,
	offsetY: 0,
	scale: 1,
	reveal: 1,
	wipe: 1,
	trackingEm: 0,
	staggerIn: null,
	staggerOut: null,
};

/**
 * Sample a text block at `timeMs`, or `null` when nothing of it is visible
 * (outside its span, fully faded, wiped to zero or typed to zero characters).
 * Enter progress is time since start over the enter duration; exit progress is
 * time until the end over the exit duration.
 */
export function sampleTextAnimationFrame(
	spec: TextAnimationSpec,
	timeMs: number,
	startMs: number,
	endMs: number,
	fontPx: number,
): TextAnimationFrame | null {
	if (!(timeMs >= startMs && timeMs <= endMs)) return null;
	const slidePx = fontPx * SLIDE_TRAVEL_EM;
	const enter = sampleAnimation(
		spec.animationIn,
		edgeProgress((timeMs - startMs) / 1000, spec.animationInDuration),
		1,
		slidePx,
	);
	const exit = sampleAnimation(
		spec.animationOut,
		edgeProgress((endMs - timeMs) / 1000, spec.animationOutDuration),
		-1,
		slidePx,
	);
	const opacity = enter.alpha * exit.alpha;
	const wipe = enter.wipe * exit.wipe;
	const reveal = Math.min(enter.reveal, exit.reveal);
	if (opacity <= 0 || wipe <= 0 || reveal <= 0) return null;
	return {
		opacity,
		offsetX: enter.offsetX + exit.offsetX,
		offsetY: enter.offsetY + exit.offsetY,
		scale: Math.max(enter.scale * exit.scale, 0.01),
		reveal,
		wipe,
		trackingEm: enter.tracking + exit.tracking,
		staggerIn: enter.stagger,
		staggerOut: exit.stagger,
	};
}

export function isRestTextFrame(frame: TextAnimationFrame): boolean {
	return (
		frame.opacity === 1 &&
		frame.offsetX === 0 &&
		frame.offsetY === 0 &&
		frame.scale === 1 &&
		frame.reveal === 1 &&
		frame.wipe === 1 &&
		frame.trackingEm === 0 &&
		frame.staggerIn === null &&
		frame.staggerOut === null
	);
}

/** A stable key for a frame, so a renderer can skip redrawing an unchanged state. */
export function textFrameKey(frame: TextAnimationFrame | null): string {
	if (!frame) return "hidden";
	if (isRestTextFrame(frame)) return "rest";
	return [
		frame.opacity,
		frame.offsetX,
		frame.offsetY,
		frame.scale,
		frame.reveal,
		frame.wipe,
		frame.trackingEm,
		frame.staggerIn ? `${frame.staggerIn.byWord}:${frame.staggerIn.progress}` : "-",
		frame.staggerOut ? `${frame.staggerOut.byWord}:${frame.staggerOut.progress}` : "-",
	].join("|");
}

/**
 * Which reveal unit each code point of `chars` belongs to, and how many units
 * there are. Whitespace rides with the unit before it.
 */
export function revealUnitMap(chars: readonly string[], byWord: boolean) {
	const map = new Array<number>(chars.length);
	let units = 0;
	let inWord = false;
	for (let index = 0; index < chars.length; index++) {
		if (/\s/.test(chars[index])) {
			inWord = false;
		} else if (!byWord || !inWord) {
			units += 1;
			inWord = true;
		}
		map[index] = Math.max(units - 1, 0);
	}
	return { map, units };
}

/** Number of code points a typewriter reveal shows: `ceil(reveal * total)`. */
export function revealedCharCount(total: number, reveal: number): number {
	if (reveal >= 1) return total;
	return Math.min(total, Math.ceil(total * Math.max(reveal, 0)));
}

/**
 * Per-code-point alpha for the stagger edges and the typewriter reveal, or
 * `null` when every character is fully visible (the block draws in one pass).
 */
export function characterAlphas(
	chars: readonly string[],
	frame: TextAnimationFrame,
): number[] | null {
	const staggerIn = frame.staggerIn && frame.staggerIn.progress < 1 ? frame.staggerIn : null;
	const staggerOut = frame.staggerOut && frame.staggerOut.progress < 1 ? frame.staggerOut : null;
	if (!staggerIn && !staggerOut && frame.reveal >= 1) return null;
	const alphas = new Array<number>(chars.length).fill(1);
	for (const edge of [staggerIn, staggerOut]) {
		if (!edge) continue;
		const { map, units } = revealUnitMap(chars, edge.byWord);
		for (let index = 0; index < chars.length; index++) {
			alphas[index] *= staggerAlpha(edge, map[index], units);
		}
	}
	const visible = revealedCharCount(chars.length, frame.reveal);
	for (let index = visible; index < chars.length; index++) alphas[index] = 0;
	return alphas;
}
