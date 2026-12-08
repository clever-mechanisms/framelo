import { describe, expect, it } from "vitest";
import {
	type AnnotationRegion,
	DEFAULT_ANNOTATION_POSITION,
	DEFAULT_ANNOTATION_SIZE,
	DEFAULT_ANNOTATION_STYLE,
} from "@/lib/scene/model/annotations";
import { normalizeAnnotationTextFx } from "@/lib/scene/textFx/textFx";
import {
	animatedTextFrameKey,
	getAnimatedTextOverscan,
	layoutTextLines,
	renderAnimatedText,
} from "./animatedTextRenderer";
import { createAnimatedTextSurface, redrawAnimatedTextSurface } from "./animatedTextSurface";
import { renderAnnotations } from "./annotationRenderer";

type Call = { op: string; args: unknown[]; alpha: number; fill: unknown; spacing: string };

/** A recording 2D context: every glyph is 10 px wide plus the letter spacing. */
function fakeContext() {
	const calls: Call[] = [];
	const state = {
		globalAlpha: 1,
		fillStyle: "#000" as unknown,
		strokeStyle: "#000" as unknown,
		letterSpacing: "0px",
		font: "",
		textBaseline: "alphabetic",
		textAlign: "start",
		lineWidth: 1,
		lineJoin: "miter",
		filter: "none",
		imageSmoothingEnabled: true,
		imageSmoothingQuality: "low",
	};
	const record =
		(op: string) =>
		(...args: unknown[]) => {
			calls.push({
				op,
				args,
				alpha: state.globalAlpha,
				fill: state.fillStyle,
				spacing: state.letterSpacing,
			});
		};
	const ctx = Object.assign(state, {
		calls,
		save: record("save"),
		restore: record("restore"),
		beginPath: record("beginPath"),
		rect: record("rect"),
		clip: record("clip"),
		fill: record("fill"),
		stroke: record("stroke"),
		roundRect: record("roundRect"),
		moveTo: record("moveTo"),
		lineTo: record("lineTo"),
		translate: record("translate"),
		scale: record("scale"),
		setTransform: record("setTransform"),
		clearRect: record("clearRect"),
		fillText: record("fillText"),
		strokeText: record("strokeText"),
		createLinearGradient: () => ({ addColorStop: () => {} }),
		measureText: (text: string) => ({
			width: Array.from(text).length * (10 + Number.parseFloat(state.letterSpacing)),
		}),
	});
	return ctx;
}

function region(overrides: Partial<AnnotationRegion> = {}): AnnotationRegion {
	return {
		id: "a",
		startMs: 1000,
		endMs: 3000,
		type: "text",
		content: "Hello world",
		position: { ...DEFAULT_ANNOTATION_POSITION },
		size: { ...DEFAULT_ANNOTATION_SIZE },
		style: { ...DEFAULT_ANNOTATION_STYLE, fontSize: 20 },
		zIndex: 1,
		...overrides,
	};
}

const BOX = { x: 100, y: 100, width: 400, height: 200 };
const fx = (raw: Record<string, unknown>) => normalizeAnnotationTextFx(raw);
const texts = (calls: Call[], op = "fillText") =>
	calls.filter((call) => call.op === op).map((call) => call.args[0]);

describe("layoutTextLines", () => {
	const measure = (text: string) => Array.from(text).length * 10;

	it("wraps like the original renderer and tracks each line's content offset", () => {
		expect(layoutTextLines("aaa bbb ccc", measure, 75)).toEqual([
			{ text: "aaa bbb", start: 0 },
			{ text: "ccc", start: 8 },
		]);
	});

	it("keeps explicit and empty lines with their offsets", () => {
		expect(layoutTextLines("ab\n\ncd", measure, 1000)).toEqual([
			{ text: "ab", start: 0 },
			{ text: "", start: 3 },
			{ text: "cd", start: 4 },
		]);
	});

	it("drops whitespace at a break and counts code points, not UTF-16 units", () => {
		expect(layoutTextLines("😀😀   bb", measure, 45)).toEqual([
			{ text: "😀😀", start: 0 },
			{ text: "bb", start: 5 },
		]);
	});
});

describe("renderAnimatedText", () => {
	it("draws nothing outside the span or at the start of a fade", () => {
		const annotation = region({ textFx: fx({ animationIn: "fade" }) });
		for (const time of [999, 1000, 3001]) {
			const ctx = fakeContext();
			renderAnimatedText(ctx as never, annotation, BOX, 1, time);
			expect(ctx.calls).toHaveLength(0);
		}
	});

	it("draws the whole line in one pass at rest", () => {
		const ctx = fakeContext();
		renderAnimatedText(
			ctx as never,
			region({ textFx: fx({ animationIn: "fade" }) }),
			BOX,
			1,
			2000,
		);
		expect(texts(ctx.calls)).toEqual(["Hello world"]);
		expect(ctx.calls.find((call) => call.op === "fillText")?.alpha).toBe(1);
		// Centred in the box: 11 glyphs x 10 px.
		expect(ctx.calls.find((call) => call.op === "fillText")?.args[1]).toBe(300 - 55);
	});

	it("fades the block by the sampled opacity", () => {
		const ctx = fakeContext();
		const annotation = region({ textFx: fx({ animationIn: "fade", animationInDuration: 1 }) });
		renderAnimatedText(ctx as never, annotation, BOX, 1, 1500);
		const alpha = ctx.calls.find((call) => call.op === "fillText")!.alpha;
		expect(alpha).toBeCloseTo(1 - 0.5 ** 3, 9);
	});

	it("types characters in place without reflowing", () => {
		const ctx = fakeContext();
		const annotation = region({
			textFx: fx({ animationIn: "typewriter", animationInDuration: 1 }),
		});
		renderAnimatedText(ctx as never, annotation, BOX, 1, 1500);
		const fills = ctx.calls.filter((call) => call.op === "fillText");
		expect(fills.map((call) => call.args[0])).toEqual(["Hello "]);
		// Same left edge as the fully typed line.
		expect(fills[0].args[1]).toBe(300 - 55);
	});

	it("staggers words with rising alpha", () => {
		const ctx = fakeContext();
		const annotation = region({
			content: "one two three",
			textFx: fx({ animationIn: "words", animationInDuration: 1 }),
		});
		renderAnimatedText(ctx as never, annotation, BOX, 1, 1300);
		const fills = ctx.calls.filter((call) => call.op === "fillText");
		expect(fills.map((call) => call.args[0])).toEqual(["one ", "two ", "three"]);
		expect(fills[0].alpha).toBeGreaterThan(fills[1].alpha);
		expect(fills[1].alpha).toBeGreaterThan(fills[2].alpha);
		expect(fills[1].args[1]).toBe((fills[0].args[1] as number) + 40);
	});

	it("uppercases, applies letter spacing, tracking and the transform", () => {
		const ctx = fakeContext();
		const annotation = region({
			content: "ab",
			textFx: fx({
				animationIn: "tracking",
				animationInDuration: 1,
				uppercase: true,
				letterSpacing: 2,
			}),
		});
		renderAnimatedText(ctx as never, annotation, BOX, 2, 1000.001);
		const fill = ctx.calls.find((call) => call.op === "fillText")!;
		expect(fill.args[0]).toBe("AB");
		// Rest spacing 2 px x scale 2, plus ~0.35 em of a 40 px font.
		expect(Number.parseFloat(fill.spacing)).toBeCloseTo(4 + 0.35 * 40, 1);
	});

	it("moves slides by the sampled offset about the box centre", () => {
		const ctx = fakeContext();
		const annotation = region({
			textFx: fx({ animationIn: "slideUp", animationInDuration: 1 }),
		});
		renderAnimatedText(ctx as never, annotation, BOX, 1, 1500);
		const translate = ctx.calls.find((call) => call.op === "translate")!;
		expect(translate.args[0]).toBe(300);
		expect(translate.args[1] as number).toBeGreaterThan(200);
	});

	it("wipes with a narrowing clip and draws shadow, glow and stroke passes", () => {
		const ctx = fakeContext();
		const annotation = region({
			textFx: fx({
				animationIn: "wipe",
				animationInDuration: 1,
				shadow: 0.5,
				glow: 1,
				strokeWidth: 2,
			}),
		});
		renderAnimatedText(ctx as never, annotation, BOX, 1, 1500);
		expect(ctx.calls.filter((call) => call.op === "clip")).toHaveLength(2);
		expect(texts(ctx.calls, "strokeText")).toEqual(["Hello world"]);
		// 1 shadow + 24 glow copies + 1 fill.
		expect(texts(ctx.calls)).toHaveLength(26);
	});

	it("draws one block background for box and pill shapes", () => {
		const ctx = fakeContext();
		const annotation = region({
			content: "aaa bbb ccc ddd eee fff ggg hhh iii jjj kkk lll mmm nnn",
			style: { ...DEFAULT_ANNOTATION_STYLE, fontSize: 20, backgroundColor: "#000000" },
			textFx: fx({ backgroundShape: "pill" }),
		});
		renderAnimatedText(ctx as never, annotation, BOX, 1, 2000);
		expect(ctx.calls.filter((call) => call.op === "roundRect")).toHaveLength(1);
		const lineCtx = fakeContext();
		renderAnimatedText(
			lineCtx as never,
			{ ...annotation, textFx: fx({ animationIn: "fade" }) },
			BOX,
			1,
			2000,
		);
		expect(lineCtx.calls.filter((call) => call.op === "roundRect").length).toBeGreaterThan(1);
	});

	it("frame keys change during an edge and settle at rest", () => {
		const annotation = region({ textFx: fx({ animationIn: "pop", animationInDuration: 0.5 }) });
		expect(animatedTextFrameKey(annotation, 1100, 1)).not.toBe(
			animatedTextFrameKey(annotation, 1200, 1),
		);
		expect(animatedTextFrameKey(annotation, 2000, 1)).toBe("rest");
		expect(animatedTextFrameKey(annotation, 2500, 1)).toBe("rest");
		expect(animatedTextFrameKey(annotation, 5000, 1)).toBe("hidden");
	});

	it("overscan grows with font, stroke and box", () => {
		const plain = region({ textFx: fx({ animationIn: "fade" }) });
		expect(getAnimatedTextOverscan(plain, 400, 200, 1)).toBe(Math.ceil(20 * 1.25 + 80));
		const stroked = region({ textFx: fx({ strokeWidth: 10 }) });
		expect(getAnimatedTextOverscan(stroked, 400, 200, 2)).toBe(Math.ceil(40 * 1.25 + 20 + 80));
	});
});

describe("renderAnnotations routing", () => {
	it("keeps the original renderer for text without fx", async () => {
		const ctx = fakeContext();
		await renderAnnotations(ctx as never, [region()], {
			canvasWidth: 1920,
			canvasHeight: 1080,
			currentTimeMs: 2000,
		});
		// The original renderer clips to the box and never sets letter spacing.
		expect(texts(ctx.calls)).toEqual(["Hello world"]);
		expect(ctx.calls.every((call) => call.spacing === "0px")).toBe(true);
		expect(ctx.calls.some((call) => call.op === "translate")).toBe(false);
	});

	it("uses the animated renderer at the export time for text with fx", async () => {
		const ctx = fakeContext();
		const annotation = region({
			textFx: fx({ animationIn: "typewriter", animationInDuration: 1 }),
		});
		await renderAnnotations(ctx as never, [annotation], {
			canvasWidth: 1920,
			canvasHeight: 1080,
			currentTimeMs: 1500,
		});
		expect(texts(ctx.calls)).toEqual(["Hello "]);
	});
});

describe("animated text surface", () => {
	it("redraws only when the frame changes", () => {
		const ctx = fakeContext();
		const canvas = {
			width: 0,
			height: 0,
			getContext: () => ctx,
		} as unknown as HTMLCanvasElement;
		const annotation = region({
			textFx: fx({ animationIn: "fade", animationInDuration: 0.5 }),
		});
		const surface = createAnimatedTextSurface(annotation, 400, 200, 1, 1, () => canvas)!;
		expect(surface.box).toEqual({
			x: surface.margin,
			y: surface.margin,
			width: 400,
			height: 200,
		});
		expect(canvas.width).toBe(400 + surface.margin * 2);
		expect(redrawAnimatedTextSurface(surface, annotation, 1100)).toBe(true);
		expect(redrawAnimatedTextSurface(surface, annotation, 1100)).toBe(false);
		expect(redrawAnimatedTextSurface(surface, annotation, 1200)).toBe(true);
		expect(redrawAnimatedTextSurface(surface, annotation, 2000)).toBe(true);
		expect(redrawAnimatedTextSurface(surface, annotation, 2500)).toBe(false);
	});

	it("rasterizes at its pixel ratio with the same layout", () => {
		const ctx = fakeContext();
		const canvas = {
			width: 0,
			height: 0,
			getContext: () => ctx,
		} as unknown as HTMLCanvasElement;
		const annotation = region({ textFx: fx({ animationIn: "fade" }) });
		const surface = createAnimatedTextSurface(annotation, 400, 200, 1, 2.5, () => canvas)!;
		expect(surface.pixelRatio).toBe(2.5);
		expect(canvas.width).toBe(Math.ceil((400 + surface.margin * 2) * 2.5));
		expect(surface.box.width).toBe(400);
		redrawAnimatedTextSurface(surface, annotation, 2000);
		const transforms = ctx.calls.filter((call) => call.op === "setTransform");
		expect(transforms.at(-1)?.args).toEqual([2.5, 0, 0, 2.5, 0, 0]);
	});

	it("refuses an empty box", () => {
		expect(createAnimatedTextSurface(region(), 0, 10, 1)).toBeNull();
	});
});
