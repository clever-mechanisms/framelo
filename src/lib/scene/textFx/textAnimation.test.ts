import { describe, expect, it } from "vitest";
import {
	characterAlphas,
	easeOutBack,
	easeOutCubic,
	edgeProgress,
	isRestTextFrame,
	POP_MIN_SCALE,
	REST_TEXT_FRAME,
	revealedCharCount,
	revealUnitMap,
	STAGGER_WINDOW,
	sampleTextAnimationFrame,
	staggerAlpha,
	TEXT_ANIMATIONS,
	type TextAnimation,
	type TextAnimationSpec,
	TRACKING_TRAVEL_EM,
	textFrameKey,
	ZOOM_MAX_SCALE,
} from "./textAnimation";

// Mirrors Cap's crates/rendering/src/text.rs tests: a 0-10 s segment with
// 1 s edges at a 48 px font.
const FONT = 48;
const spec = (animationIn: TextAnimation, animationOut: TextAnimation): TextAnimationSpec => ({
	animationIn,
	animationOut,
	animationInDuration: 1,
	animationOutDuration: 1,
});
const sample = (animationIn: TextAnimation, animationOut: TextAnimation, seconds: number) =>
	sampleTextAnimationFrame(spec(animationIn, animationOut), seconds * 1000, 0, 10_000, FONT);

describe("easing", () => {
	it("clamps and hits the ends", () => {
		expect(easeOutCubic(-1)).toBe(0);
		expect(easeOutCubic(0)).toBe(0);
		expect(easeOutCubic(1)).toBe(1);
		expect(easeOutCubic(2)).toBe(1);
		expect(easeOutBack(0)).toBeCloseTo(0, 12);
		expect(easeOutBack(1)).toBe(1);
	});

	it("ease-out-back overshoots before settling (c1 = 1.70158)", () => {
		expect(Math.max(...[0.5, 0.6, 0.7, 0.8].map(easeOutBack))).toBeGreaterThan(1);
	});

	it("an edge of zero (or invalid) length is always complete", () => {
		expect(edgeProgress(0, 0)).toBe(1);
		expect(edgeProgress(0, Number.NaN)).toBe(1);
		expect(edgeProgress(0.5, 1)).toBe(0.5);
		expect(edgeProgress(-1, 1)).toBe(0);
		expect(edgeProgress(5, 1)).toBe(1);
	});
});

describe("sampleTextAnimationFrame", () => {
	it("is null outside the span and inclusive at its ends", () => {
		expect(sample("none", "none", -0.001)).toBeNull();
		expect(sample("none", "none", 10.001)).toBeNull();
		expect(sample("none", "none", 0)).toEqual(REST_TEXT_FRAME);
		expect(sample("none", "none", 10)).toEqual(REST_TEXT_FRAME);
	});

	it("is deterministic: the same time always gives the same frame", () => {
		for (const animation of TEXT_ANIMATIONS) {
			for (const seconds of [0.013, 0.25, 0.5, 0.99, 5, 9.5, 9.999]) {
				const first = sample(animation, animation, seconds);
				const second = sample(animation, animation, seconds);
				expect(second).toEqual(first);
				expect(textFrameKey(second)).toBe(textFrameKey(first));
			}
		}
	});

	it("every animation rests at identity mid-segment", () => {
		for (const animation of TEXT_ANIMATIONS) {
			const frame = sample(animation, animation, 5);
			expect(frame && isRestTextFrame(frame)).toBe(true);
			expect(textFrameKey(frame)).toBe("rest");
		}
	});

	it("fade ramps in and out", () => {
		const early = sample("fade", "fade", 0.25)!;
		expect(early.opacity).toBeGreaterThan(0);
		expect(early.opacity).toBeLessThan(1);
		const late = sample("fade", "fade", 9.75)!;
		expect(late.opacity).toBeGreaterThan(0);
		expect(late.opacity).toBeLessThan(1);
		expect(sample("fade", "fade", 0)).toBeNull();
	});

	it("slide up enters from below and exits above", () => {
		expect(sample("slideUp", "slideUp", 0.25)!.offsetY).toBeGreaterThan(0);
		expect(sample("slideUp", "slideUp", 9.75)!.offsetY).toBeLessThan(0);
	});

	it("slides enter from opposite sides and exit through", () => {
		const left = sample("slideLeft", "slideLeft", 0.1)!;
		expect(left.offsetX).toBeGreaterThan(0);
		expect(left.offsetY).toBe(0);
		expect(sample("slideLeft", "slideLeft", 9.9)!.offsetX).toBeLessThan(0);
		expect(sample("slideRight", "slideRight", 0.1)!.offsetX).toBeLessThan(0);
		expect(sample("slideDown", "slideDown", 0.1)!.offsetY).toBeLessThan(0);
	});

	it("slides travel at most half the font size", () => {
		const start = sampleTextAnimationFrame(spec("slideUp", "none"), 1e-9, 0, 10_000, FONT)!;
		expect(start.offsetY).toBeLessThanOrEqual(FONT * 0.5);
		expect(start.offsetY).toBeGreaterThan(FONT * 0.49);
	});

	it("pop scales up from its minimum", () => {
		const entering = sample("pop", "none", 0.05)!;
		expect(entering.scale).toBeLessThan(1);
		expect(entering.scale).toBeGreaterThanOrEqual(POP_MIN_SCALE);
	});

	it("zoom starts large; bounce overshoots its rest position", () => {
		const zoom = sample("zoom", "none", 0.05)!;
		expect(zoom.scale).toBeGreaterThan(1.25);
		expect(zoom.scale).toBeLessThan(ZOOM_MAX_SCALE);
		expect(sample("bounce", "none", 0.05)!.offsetY).toBeGreaterThan(0);
		expect(sample("bounce", "none", 0.8)!.offsetY).toBeLessThan(0);
	});

	it("wipe reveals width without fading and shows nothing at zero", () => {
		const half = sample("wipe", "wipe", 0.5)!;
		expect(half.opacity).toBe(1);
		expect(half.wipe).toBeGreaterThan(0.5);
		expect(half.wipe).toBeLessThan(1);
		expect(sample("wipe", "wipe", 9.8)!.wipe).toBeLessThan(1);
		expect(sample("wipe", "wipe", 0)).toBeNull();
	});

	it("words and letters carry their edge progress without fading the block", () => {
		const entering = sample("words", "letters", 0.25)!;
		expect(entering.staggerIn).toEqual({ byWord: true, progress: 0.25 });
		expect(entering.staggerOut).toBeNull();
		expect(entering.opacity).toBe(1);
		expect(staggerAlpha(entering.staggerIn!, 0, 2)).toBe(easeOutCubic(0.25 / STAGGER_WINDOW));
		expect(staggerAlpha(entering.staggerIn!, 1, 2)).toBeLessThan(0.2);
		expect(sample("words", "letters", 9.5)!.staggerOut).toEqual({
			byWord: false,
			progress: 0.5,
		});
	});

	it("tracking widens letter spacing while entering", () => {
		const entering = sample("tracking", "none", 0.05)!;
		expect(entering.trackingEm).toBeCloseTo((1 - easeOutCubic(0.05)) * TRACKING_TRAVEL_EM, 9);
	});

	it("typewriter reveals over time and starts empty", () => {
		expect(sample("typewriter", "none", 0)).toBeNull();
		const mid = sample("typewriter", "none", 0.5)!;
		expect(mid.reveal).toBe(0.5);
		expect(mid.opacity).toBe(1);
		expect(sample("typewriter", "none", 2)!.reveal).toBe(1);
	});

	it("combines overlapping edges of a short segment", () => {
		// 400 ms segment with 1 s edges: both edges are mid-flight at once.
		const frame = sampleTextAnimationFrame(spec("fade", "zoom"), 200, 0, 400, FONT)!;
		expect(frame.opacity).toBeCloseTo(easeOutCubic(0.2) * easeOutCubic(0.2), 12);
		expect(frame.scale).toBeGreaterThan(1);
	});

	it("zero-length edges show the text instantly", () => {
		const frame = sampleTextAnimationFrame(
			{ ...spec("fade", "fade"), animationInDuration: 0, animationOutDuration: 0 },
			0,
			0,
			10_000,
			FONT,
		);
		expect(frame).toEqual(REST_TEXT_FRAME);
	});
});

describe("per-character reveal", () => {
	it("maps code points to words with whitespace riding on the previous unit", () => {
		expect(revealUnitMap(Array.from("ab cd  e"), true)).toEqual({
			map: [0, 0, 0, 1, 1, 1, 1, 2],
			units: 3,
		});
		expect(revealUnitMap(Array.from("ab c"), false)).toEqual({ map: [0, 1, 1, 2], units: 3 });
		expect(revealUnitMap([], true)).toEqual({ map: [], units: 0 });
	});

	it("typewriter count rounds up and never splits a code point", () => {
		expect(revealedCharCount(5, 0.5)).toBe(3);
		expect(revealedCharCount(5, 0)).toBe(0);
		expect(revealedCharCount(5, 1)).toBe(5);
		const chars = Array.from("a😀b");
		const alphas = characterAlphas(chars, { ...REST_TEXT_FRAME, reveal: 0.5 })!;
		expect(alphas).toEqual([1, 1, 0]);
	});

	it("returns null when nothing is per-character", () => {
		expect(characterAlphas(Array.from("hello"), REST_TEXT_FRAME)).toBeNull();
	});

	it("stagger alphas rise with unit order and finish together", () => {
		const chars = Array.from("one two three");
		const entering = characterAlphas(chars, {
			...REST_TEXT_FRAME,
			staggerIn: { byWord: true, progress: 0.3 },
		})!;
		expect(entering[0]).toBeGreaterThan(entering[4]);
		expect(entering[4]).toBeGreaterThan(entering[8]);
		const done = characterAlphas(chars, {
			...REST_TEXT_FRAME,
			staggerIn: { byWord: true, progress: 1 },
		});
		expect(done).toBeNull();
		expect(staggerAlpha({ byWord: true, progress: 0.9999999 }, 2, 3)).toBeCloseTo(1, 5);
	});
});
