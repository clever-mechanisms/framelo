import { afterEach, describe, expect, it, vi } from "vitest";
import { createAnnotationMask } from "@/lib/scene/frame/annotationMask";
import { type AnnotationRegion, DEFAULT_ANNOTATION_STYLE } from "@/lib/scene/model/annotations";
import { renderAnnotations, renderAnnotationToCanvas } from "./annotationRenderer";
import { renderTextAnnotationToCanvas } from "./annotationText";

function blur(overrides: Partial<AnnotationRegion>): AnnotationRegion {
	return {
		id: "blur",
		startMs: 0,
		endMs: 1000,
		type: "blur",
		content: "",
		position: { x: 10, y: 10 },
		size: { width: 20, height: 20 },
		style: { ...DEFAULT_ANNOTATION_STYLE, borderRadius: 0 },
		zIndex: 1,
		blurIntensity: 20,
		...overrides,
	};
}

function recordingContext() {
	const calls: string[] = [];
	const record =
		(name: string) =>
		(...args: unknown[]) =>
			calls.push(`${name}${args.length > 0 ? ` ${args.join(" ")}` : ""}`);
	const ctx = {
		canvas: {},
		save: record("save"),
		restore: record("restore"),
		beginPath: record("beginPath"),
		rect: record("rect"),
		roundRect: record("roundRect"),
		clip: record("clip"),
		fill: record("fill"),
		fillRect: record("fillRect"),
		drawImage: record("drawImage"),
		set fillStyle(value: string) {
			calls.push(`fillStyle ${value}`);
		},
		set filter(value: string) {
			calls.push(`filter ${value}`);
		},
	} as unknown as CanvasRenderingContext2D;
	return { ctx, calls };
}

describe("renderAnnotations with masks", () => {
	it("keeps the classic blur path for blur annotations without a mask", async () => {
		const { ctx, calls } = recordingContext();
		await renderAnnotations(ctx, [blur({})], {
			canvasWidth: 1000,
			canvasHeight: 500,
			currentTimeMs: 500,
		});
		expect(calls).toContain("roundRect 100 50 200 100 0");
		expect(calls).toContain("clip");
	});

	it("leaves pixelate and soft blur to the Pixi pass", async () => {
		const { ctx, calls } = recordingContext();
		await renderAnnotations(
			ctx,
			[
				blur({ id: "p", mask: createAnnotationMask("pixelate") }),
				blur({ id: "b", mask: createAnnotationMask("blur") }),
			],
			{ canvasWidth: 1000, canvasHeight: 500, currentTimeMs: 500 },
		);
		expect(calls).toEqual([]);
	});

	it("dims around spotlights before drawing the other annotations, through the camera", async () => {
		const { ctx, calls } = recordingContext();
		await renderAnnotations(
			ctx,
			[
				blur({ id: "classic", zIndex: 0 }),
				blur({
					id: "spot",
					zIndex: 5,
					mask: { ...createAnnotationMask("spotlight"), fadeMs: 0 },
				}),
			],
			{
				canvasWidth: 1000,
				canvasHeight: 500,
				currentTimeMs: 500,
				scaleFactor: 1,
				sceneTransform: { scale: 2, x: -100, y: -50 },
			},
		);
		expect(calls.slice(0, 7)).toEqual([
			"save",
			"fillStyle rgba(0, 0, 0, 0.5)",
			"beginPath",
			"rect 0 0 1000 500",
			"rect 100 50 400 200",
			"fill evenodd",
			"restore",
		]);
		expect(calls).toContain("roundRect 100 50 400 200 0");
	});
});

describe("renderTextAnnotationToCanvas", () => {
	/** A canvas whose context records draw calls; glyphs are 10 px wide. */
	function stubCanvases() {
		const canvases: { width: number; height: number; calls: string[] }[] = [];
		vi.stubGlobal("document", {
			createElement: () => {
				const calls: string[] = [];
				const ctx = new Proxy(
					{ measureText: (text: string) => ({ width: text.length * 10 }) },
					{
						get: (target, key) =>
							key in target
								? target[key as keyof typeof target]
								: (...args: unknown[]) =>
										calls.push(`${String(key)} ${args.join(" ")}`),
						set: () => true,
					},
				);
				const canvas = { width: 0, height: 0, calls, getContext: () => ctx };
				canvases.push(canvas);
				return canvas;
			},
		});
		return canvases;
	}

	afterEach(() => vi.unstubAllGlobals());

	const text: AnnotationRegion = {
		id: "text",
		startMs: 0,
		endMs: 1000,
		type: "text",
		content: "Sharp under zoom",
		position: { x: 10, y: 10 },
		size: { width: 20, height: 10 },
		style: { ...DEFAULT_ANNOTATION_STYLE },
		zIndex: 1,
	};

	it("draws the ratio-1 layout into a canvas scaled by the pixel ratio", async () => {
		const canvases = stubCanvases();
		await renderAnnotationToCanvas(text, 200.4, 80, 1);
		renderTextAnnotationToCanvas(text, 200.4, 80, 1, 2.5);
		const [base, sharp] = canvases;
		expect([base.width, base.height]).toEqual([201, 80]);
		expect([sharp.width, sharp.height]).toEqual([Math.ceil(201 * 2.5), 200]);
		expect(sharp.calls[0]).toBe("setTransform 2.5 0 0 2.5 0 0");
		// Same lines at the same box coordinates.
		expect(sharp.calls.slice(1)).toEqual(base.calls.slice(1));
	});
});
