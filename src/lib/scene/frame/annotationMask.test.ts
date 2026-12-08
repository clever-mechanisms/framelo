import { describe, expect, it } from "vitest";
import { normalizeAnnotationMask } from "@/lib/project/annotationMaskPersistence";
import { normalizeProjectEditor } from "@/lib/project/projectPersistence";
import { type AnnotationRegion, DEFAULT_ANNOTATION_STYLE } from "@/lib/scene/model/annotations";
import type { ClipRegion } from "@/lib/scene/model/clips";
import { rippleAnnotationRegions, rippleRegions } from "../model/clipSequence";
import {
	type AnnotationMask,
	createAnnotationMask,
	getActiveAnnotationMask,
	getSpotlightDim,
	isCanvasCompositedAnnotation,
	isPixelMaskAnnotation,
	listMaskKeyframeTimes,
	MASK_EFFECT_CONTRACT,
	type MaskFrameGeometry,
	normalizeMaskEffectAmount,
	prepareAnnotationMasks,
	renderSpotlightMasks,
	resolveAnnotationAtTime,
	resolveMaskState,
} from "./annotationMask";
import {
	addMaskKeyframe,
	applyAnnotationRectEdit,
	clearMaskKeyframes,
	getMaskKeyframeTime,
	removeMaskKeyframe,
	setAnnotationMaskEffect,
	upsertKeyframe,
} from "./annotationMaskEditing";

function annotation(overrides: Partial<AnnotationRegion> = {}): AnnotationRegion {
	return {
		id: "mask-1",
		startMs: 1000,
		endMs: 5000,
		type: "blur",
		content: "",
		position: { x: 10, y: 20 },
		size: { width: 30, height: 40 },
		style: { ...DEFAULT_ANNOTATION_STYLE },
		zIndex: 1,
		blurIntensity: 20,
		...overrides,
	};
}

function mask(overrides: Partial<AnnotationMask> = {}): AnnotationMask {
	return { ...createAnnotationMask("pixelate"), ...overrides };
}

const FULL_HD: MaskFrameGeometry = {
	frameWidth: 1920,
	frameHeight: 1080,
	recordingRect: { x: 0, y: 0, width: 1920, height: 1080 },
	camera: { scale: 1, x: 0, y: 0 },
};

describe("Cap's mask effect contract", () => {
	it("keeps Cap's constants and defaults", () => {
		expect(MASK_EFFECT_CONTRACT).toEqual({
			blurEncodingOffset: 1000,
			defaultAmount: 16,
			minAmount: 4,
			maxAmount: 80,
		});
		expect(createAnnotationMask("blur")).toEqual({
			effect: "blur",
			amount: 16,
			feather: 0.1,
			darkness: 0.5,
			intensity: 1,
			fadeMs: 150,
			keyframes: { position: [], size: [], intensity: [] },
		});
	});

	it.each([
		[Number.NaN, 16],
		[0, 16],
		[-3, 16],
		[2, 4],
		[18, 18],
		[500, 80],
	])("normalizes amount %s to %s", (input, expected) => {
		expect(normalizeMaskEffectAmount(input)).toBe(expected);
	});
});

describe("keyframe interpolation", () => {
	const keyed = annotation({
		mask: mask({
			keyframes: {
				// Out of order on purpose: interpolation sorts like Cap.
				position: [
					{ timeMs: 2000, x: 50, y: 60 },
					{ timeMs: 0, x: 10, y: 20 },
				],
				size: [{ timeMs: 1000, width: 20, height: 10 }],
				intensity: [
					{ timeMs: 0, value: 0 },
					{ timeMs: 1000, value: 1 },
				],
			},
		}),
	});

	it("is linear between keyframes, relative to the annotation start", () => {
		const state = resolveMaskState(keyed, 1000 + 500);
		expect(state.position).toEqual({ x: 20, y: 30 });
		expect(state.intensity).toBeCloseTo(0.5);
	});

	it("holds the first value before and the last after the keyframes", () => {
		expect(resolveMaskState(keyed, 0).position).toEqual({ x: 10, y: 20 });
		expect(resolveMaskState(keyed, 9000).position).toEqual({ x: 50, y: 60 });
		// A single keyframe overrides the static value everywhere.
		expect(resolveMaskState(keyed, 1000).size).toEqual({ width: 20, height: 10 });
		expect(resolveMaskState(keyed, 4000).size).toEqual({ width: 20, height: 10 });
	});

	it("uses the static values without keyframes", () => {
		const still = annotation({ mask: mask() });
		expect(resolveMaskState(still, 3000)).toEqual({
			position: { x: 10, y: 20 },
			size: { width: 30, height: 40 },
			intensity: 1,
		});
		expect(resolveAnnotationAtTime(still, 3000)).toBe(still);
		const classic = annotation();
		expect(resolveAnnotationAtTime(classic, 3000)).toBe(classic);
	});

	it("does not divide by zero on keyframes at the same time", () => {
		const doubled = annotation({
			mask: mask({
				keyframes: {
					position: [
						{ timeMs: 500, x: 0, y: 0 },
						{ timeMs: 500, x: 100, y: 100 },
					],
					size: [],
					intensity: [],
				},
			}),
		});
		const state = resolveMaskState(doubled, 1500);
		expect(Number.isFinite(state.position.x)).toBe(true);
	});

	it("is deterministic", () => {
		const geometry = { ...FULL_HD, camera: { scale: 1.7, x: -300, y: -120 } };
		const first = prepareAnnotationMasks([keyed], 2234.5, geometry);
		const second = prepareAnnotationMasks([structuredClone(keyed)], 2234.5, geometry);
		expect(second).toEqual(first);
	});
});

describe("prepareAnnotationMasks", () => {
	it("skips classic blurs, other types and inactive masks", () => {
		const masks = prepareAnnotationMasks(
			[
				annotation({ id: "classic" }),
				annotation({ id: "text", type: "text", mask: mask() }),
				annotation({ id: "later", startMs: 6000, endMs: 7000, mask: mask() }),
				annotation({ id: "on", mask: mask() }),
			],
			3000,
			FULL_HD,
		);
		expect(masks.map((entry) => entry.id)).toEqual(["on"]);
	});

	it("orders masks by zIndex with stable ties (Cap's lane order)", () => {
		const masks = prepareAnnotationMasks(
			[
				annotation({ id: "front", zIndex: 3, mask: mask() }),
				annotation({ id: "back", zIndex: 1, mask: mask() }),
				annotation({ id: "front-later", zIndex: 3, mask: mask() }),
			],
			3000,
			FULL_HD,
		);
		expect(masks.map((entry) => entry.id)).toEqual(["back", "front", "front-later"]);
	});

	it("scales the effect with the output height like Cap", () => {
		const segment = [annotation({ mask: mask({ amount: 18 }) })];
		const at = (width: number, height: number) =>
			prepareAnnotationMasks(segment, 3000, {
				...FULL_HD,
				frameWidth: width,
				frameHeight: height,
				recordingRect: { x: 0, y: 0, width, height },
			})[0].effectSize;
		expect(at(872, 720)).toBeCloseTo(12);
		expect(at(1308, 1080)).toBeCloseTo(18);
		expect(at(2616, 2160)).toBeCloseTo(36);
	});

	it("follows the camera: rectangle, pixel grid and effect size", () => {
		const segment = [annotation({ mask: mask({ amount: 20 }) })];
		const [still] = prepareAnnotationMasks(segment, 3000, FULL_HD);
		const [zoomed] = prepareAnnotationMasks(segment, 3000, {
			...FULL_HD,
			camera: { scale: 2, x: -400, y: -100 },
		});
		expect(still.rect).toEqual({ x: 192, y: 216, width: 576, height: 432 });
		expect(zoomed.rect).toEqual({ x: -16, y: 332, width: 1152, height: 864 });
		expect(zoomed.effectSize).toBeCloseTo(still.effectSize * 2);
		expect(zoomed.gridOrigin).toEqual({ x: -400, y: -100 });
	});

	it("places the mask inside the recording rectangle", () => {
		const [prepared] = prepareAnnotationMasks([annotation({ mask: mask() })], 3000, {
			...FULL_HD,
			recordingRect: { x: 100, y: 50, width: 1000, height: 500 },
		});
		expect(prepared.rect).toEqual({ x: 200, y: 150, width: 300, height: 200 });
		expect(prepared.center.x).toBeCloseTo(350 / 1920);
		expect(prepared.size.y).toBeCloseTo(200 / 1080);
	});

	it("feathers sensitive masks by the shorter side and keeps spotlights sharp", () => {
		const [sensitive] = prepareAnnotationMasks(
			[annotation({ mask: mask({ feather: 0.5 }) })],
			3000,
			FULL_HD,
		);
		expect(sensitive.feather).toBeCloseTo(Math.min(0.3, 0.4) * 0.5 * 0.5);
		const [spotlight] = prepareAnnotationMasks(
			[annotation({ mask: { ...createAnnotationMask("spotlight"), feather: 1 } })],
			3000,
			FULL_HD,
		);
		expect(spotlight.feather).toBe(0.0001);
		expect(spotlight.effectSize).toBe(0);
	});

	it("never blends sensitive masks with the source (opacity stays 1)", () => {
		const [prepared] = prepareAnnotationMasks(
			[
				annotation({
					mask: mask({
						intensity: 0.01,
						keyframes: {
							position: [],
							size: [],
							intensity: [{ timeMs: 0, value: 0.01 }],
						},
					}),
				}),
			],
			3000,
			FULL_HD,
		);
		expect(prepared.opacity).toBe(1);
	});

	it("fades spotlights in and out over fadeMs", () => {
		const spotlight = annotation({
			mask: { ...createAnnotationMask("spotlight"), darkness: 0.8, fadeMs: 200 },
		});
		const at = (timeMs: number) => prepareAnnotationMasks([spotlight], timeMs, FULL_HD)[0];
		expect(at(1000).opacity).toBe(0);
		expect(at(1100).opacity).toBeCloseTo(0.5);
		expect(at(3000).opacity).toBe(1);
		expect(at(4950).opacity).toBeCloseTo(0.25);
		expect(getSpotlightDim(at(3000))).toBeCloseTo(0.8);
	});

	it("draws spotlights as an even-odd dim around the rectangle", () => {
		const calls: string[] = [];
		const ctx = {
			save: () => calls.push("save"),
			restore: () => calls.push("restore"),
			beginPath: () => calls.push("beginPath"),
			rect: (x: number, y: number, w: number, h: number) =>
				calls.push(`rect ${x} ${y} ${w} ${h}`),
			fill: (rule: string) => calls.push(`fill ${rule}`),
			set fillStyle(value: string) {
				calls.push(`fillStyle ${value}`);
			},
		} as unknown as CanvasRenderingContext2D;
		const masks = prepareAnnotationMasks(
			[
				annotation({ id: "pixels", mask: mask() }),
				annotation({
					id: "spot",
					mask: { ...createAnnotationMask("spotlight"), fadeMs: 0 },
				}),
			],
			3000,
			FULL_HD,
		);
		renderSpotlightMasks(ctx, masks, 1920, 1080);
		expect(calls).toEqual([
			"save",
			"fillStyle rgba(0, 0, 0, 0.5)",
			"beginPath",
			"rect 0 0 1920 1080",
			"rect 192 216 576 432",
			"fill evenodd",
			"restore",
		]);
	});

	it("routes effects to the right renderer", () => {
		expect(isCanvasCompositedAnnotation(annotation())).toBe(true);
		expect(isCanvasCompositedAnnotation(annotation({ mask: mask() }))).toBe(false);
		expect(
			isCanvasCompositedAnnotation(annotation({ mask: createAnnotationMask("spotlight") })),
		).toBe(true);
		expect(isPixelMaskAnnotation(annotation({ mask: createAnnotationMask("blur") }))).toBe(
			true,
		);
		expect(isPixelMaskAnnotation(annotation({ mask: createAnnotationMask("spotlight") }))).toBe(
			false,
		);
		expect(isCanvasCompositedAnnotation(annotation({ type: "text" }))).toBe(false);
	});
});

describe("keyframe editing", () => {
	it("upserts and removes within Cap's 1 ms window", () => {
		const keys = upsertKeyframe([{ timeMs: 100, value: 0.1 }], { timeMs: 100.4, value: 0.9 });
		expect(keys).toEqual([{ timeMs: 100.4, value: 0.9 }]);
		expect(upsertKeyframe(keys, { timeMs: 50, value: 0.5 }).map((key) => key.timeMs)).toEqual([
			50, 100.4,
		]);
	});

	it("moves the static rectangle until a property has keyframes", () => {
		const still = annotation({ mask: mask() });
		const moved = applyAnnotationRectEdit(still, { position: { x: 1, y: 2 } }, 2000);
		expect(moved.position).toEqual({ x: 1, y: 2 });
		expect(moved.mask?.keyframes.position).toEqual([]);

		const keyed = addMaskKeyframe(still, 0);
		const edited = applyAnnotationRectEdit(
			keyed,
			{ position: { x: 40, y: 50 }, size: { width: 5, height: 6 } },
			3000,
		);
		expect(edited.position).toEqual(still.position);
		expect(edited.mask?.keyframes.position).toEqual([
			{ timeMs: 0, x: 10, y: 20 },
			{ timeMs: 2000, x: 40, y: 50 },
		]);
		expect(edited.mask?.keyframes.size).toEqual([
			{ timeMs: 0, width: 30, height: 40 },
			{ timeMs: 2000, width: 5, height: 6 },
		]);
		expect(resolveAnnotationAtTime(edited, 2000).position).toEqual({ x: 25, y: 35 });
		// Outside the annotation there is no keyframe time: the static value changes.
		expect(applyAnnotationRectEdit(keyed, { position: { x: 9, y: 9 } }, 9000).position).toEqual(
			{ x: 9, y: 9 },
		);
	});

	it("adds keyframes for every animated property of the effect", () => {
		const spotlight = annotation({ mask: createAnnotationMask("spotlight") });
		const keyed = addMaskKeyframe(spotlight, 500);
		expect(keyed.mask?.keyframes.intensity).toEqual([{ timeMs: 500, value: 1 }]);
		expect(
			addMaskKeyframe(annotation({ mask: mask() }), 500).mask?.keyframes.intensity,
		).toEqual([]);
		expect(listMaskKeyframeTimes(addMaskKeyframe(keyed, 1500).mask)).toEqual([500, 1500]);
	});

	it("keeps the shown values when the last keyframe goes", () => {
		const keyed = applyAnnotationRectEdit(
			addMaskKeyframe(annotation({ mask: mask() }), 0),
			{ position: { x: 70, y: 70 } },
			1000,
		);
		const single = removeMaskKeyframe(
			{
				...keyed,
				mask: {
					...(keyed.mask as AnnotationMask),
					keyframes: {
						position: [{ timeMs: 0, x: 70, y: 70 }],
						size: [],
						intensity: [],
					},
				},
			},
			0,
		);
		expect(single.position).toEqual({ x: 70, y: 70 });
		expect(listMaskKeyframeTimes(single.mask)).toEqual([]);

		const cleared = clearMaskKeyframes(
			applyAnnotationRectEdit(
				addMaskKeyframe(annotation({ mask: mask() }), 0),
				{ position: { x: 30, y: 40 } },
				3000,
			),
			2000,
		);
		expect(cleared.position).toEqual({ x: 20, y: 30 });
		expect(listMaskKeyframeTimes(cleared.mask)).toEqual([]);
	});

	it("reports keyframe times only inside the annotation", () => {
		const region = annotation();
		expect(getMaskKeyframeTime(region, 999)).toBeNull();
		expect(getMaskKeyframeTime(region, 1000)).toBe(0);
		expect(getMaskKeyframeTime(region, 2500.4)).toBe(1500);
		expect(getMaskKeyframeTime(region, 5001)).toBeNull();
	});

	it("switches effects and back to the classic blur", () => {
		const pixelated = setAnnotationMaskEffect(annotation(), "pixelate");
		expect(pixelated.mask?.effect).toBe("pixelate");
		const spotlight = setAnnotationMaskEffect(
			{ ...pixelated, mask: mask({ amount: 40 }) },
			"spotlight",
		);
		expect(spotlight.mask).toMatchObject({ effect: "spotlight", amount: 40 });
		const classic = setAnnotationMaskEffect(spotlight, undefined);
		expect("mask" in classic).toBe(false);
		expect(classic.blurIntensity).toBe(20);
	});

	it("ignores a keyframed mask left on an annotation switched to another type", () => {
		const keyed = applyAnnotationRectEdit(
			addMaskKeyframe(annotation({ mask: mask() }), 0),
			{ position: { x: 70, y: 70 } },
			3000,
		);
		const text = { ...keyed, type: "text" as const, content: "Hi" };
		// Export draws text at its static rectangle, so the preview must not animate it.
		expect(resolveAnnotationAtTime(text, 3000)).toBe(text);
		// Dragging it moves the text, not a keyframe the renderers never read.
		const moved = applyAnnotationRectEdit(text, { position: { x: 1, y: 2 } }, 3000);
		expect(moved.position).toEqual({ x: 1, y: 2 });
		expect(moved.mask?.keyframes.position).toEqual(keyed.mask?.keyframes.position);
		expect(getActiveAnnotationMask(text)).toBeUndefined();
		// Switching back to blur brings the mask back untouched.
		expect(getActiveAnnotationMask({ ...moved, type: "blur" })).toBe(keyed.mask);
	});
});

describe("persistence", () => {
	it("rejects unknown masks so the classic blur stays", () => {
		expect(normalizeAnnotationMask(undefined)).toBeUndefined();
		expect(normalizeAnnotationMask("pixelate")).toBeUndefined();
		expect(normalizeAnnotationMask({ effect: "swirl" })).toBeUndefined();
	});

	it("fills defaults and sanitizes keyframes", () => {
		expect(
			normalizeAnnotationMask({
				effect: "spotlight",
				amount: 0,
				darkness: 3,
				fadeMs: 99999,
				keyframes: {
					position: [
						{ timeMs: 900.6, x: 1, y: 2 },
						{ timeMs: -5, x: 3, y: 4 },
						{ timeMs: 901, x: 5, y: 6 },
						{ timeMs: "x", x: 1, y: 1 },
						{ timeMs: 10, x: Number.NaN, y: 1 },
					],
					size: [{ timeMs: 0, width: 0, height: 20000 }],
					intensity: [{ timeMs: 0, value: 4 }],
				},
			}),
		).toEqual({
			effect: "spotlight",
			amount: 16,
			feather: 0.1,
			darkness: 1,
			intensity: 1,
			fadeMs: 2000,
			keyframes: {
				position: [
					{ timeMs: 0, x: 3, y: 4 },
					{ timeMs: 901, x: 5, y: 6 },
				],
				size: [{ timeMs: 0, width: 1, height: 10000 }],
				intensity: [{ timeMs: 0, value: 1 }],
			},
		});
	});

	it("loads old projects without a mask exactly as before", () => {
		const legacy = {
			id: "blur-1",
			startMs: 0,
			endMs: 1000,
			type: "blur",
			content: "",
			position: { x: 5, y: 6 },
			size: { width: 20, height: 10 },
			zIndex: 1,
			blurIntensity: 33,
			blurColor: "#000000",
		};
		const [loaded] = normalizeProjectEditor({
			annotationRegions: [legacy] as never,
		}).annotationRegions;
		expect("mask" in loaded).toBe(false);
		expect(loaded).toMatchObject({
			type: "blur",
			blurIntensity: 33,
			blurColor: "#000000",
			position: { x: 5, y: 6 },
		});
		expect(prepareAnnotationMasks([loaded], 500, FULL_HD)).toEqual([]);
		expect(isCanvasCompositedAnnotation(loaded)).toBe(true);
	});

	it("round-trips a keyframed mask", () => {
		const region = applyAnnotationRectEdit(
			addMaskKeyframe(annotation({ mask: createAnnotationMask("blur") }), 0),
			{ position: { x: 60, y: 10 } },
			3000,
		);
		const [loaded] = normalizeProjectEditor({
			annotationRegions: [JSON.parse(JSON.stringify(region))] as never,
		}).annotationRegions;
		expect(loaded.mask).toEqual(region.mask);
	});

	it("remaps keyframes when a saved project's clip gaps close", () => {
		const region = annotation({
			startMs: 3500,
			endMs: 4500,
			mask: mask({
				keyframes: {
					position: [
						{ timeMs: 0, x: 0, y: 0 },
						{ timeMs: 1000, x: 50, y: 50 },
					],
					size: [],
					intensity: [],
				},
			}),
		});
		const editor = normalizeProjectEditor({
			clipRegions: [
				{ id: "a", startMs: 0, endMs: 2000, speed: 1 },
				{ id: "b", startMs: 3000, endMs: 6000, sourceStartMs: 5000, speed: 1 },
			],
			annotationRegions: [region] as never,
		});
		expect(editor.annotationRegions[0]).toMatchObject({ startMs: 2500, endMs: 3500 });
		expect(
			editor.annotationRegions[0].mask?.keyframes.position.map((key) => key.timeMs),
		).toEqual([0, 1000]);
	});
});

describe("rippleAnnotationRegions", () => {
	const clipsBefore: ClipRegion[] = [
		{ id: "a", startMs: 0, endMs: 2000, speed: 1 },
		{ id: "b", startMs: 2000, endMs: 5000, sourceStartMs: 2000, speed: 1 },
	];

	it("matches rippleRegions for annotations without keyframes", () => {
		const regions = [annotation({ startMs: 1000, endMs: 3000 }), annotation({ id: "2" })];
		const after = [{ ...clipsBefore[1], startMs: 0, endMs: 3000 }];
		expect(rippleAnnotationRegions(regions, clipsBefore, after)).toEqual(
			rippleRegions(regions, clipsBefore, after),
		);
	});

	it("keeps keyframes on the same footage when an earlier clip is deleted", () => {
		const region = annotation({
			startMs: 1000,
			endMs: 3000,
			mask: mask({
				keyframes: {
					position: [
						{ timeMs: 0, x: 0, y: 0 },
						{ timeMs: 500, x: 10, y: 10 },
						{ timeMs: 1500, x: 30, y: 30 },
						{ timeMs: 2000, x: 40, y: 40 },
					],
					size: [],
					intensity: [],
				},
			}),
		});
		const after = [{ ...clipsBefore[1], startMs: 0, endMs: 3000 }];
		const [moved] = rippleAnnotationRegions([region], clipsBefore, after);
		expect(moved).toMatchObject({ startMs: 0, endMs: 1000 });
		// Keyframes on deleted footage collapse onto the cut; the rest keep their source frames.
		expect(moved.mask?.keyframes.position).toEqual([
			{ timeMs: 0, x: 10, y: 10 },
			{ timeMs: 500, x: 30, y: 30 },
			{ timeMs: 1000, x: 40, y: 40 },
		]);
	});

	it("stretches keyframe times with a clip speed change", () => {
		const region = annotation({
			startMs: 2000,
			endMs: 5000,
			mask: mask({
				keyframes: {
					position: [],
					size: [
						{ timeMs: 0, width: 10, height: 10 },
						{ timeMs: 3000, width: 20, height: 20 },
					],
					intensity: [],
				},
			}),
		});
		const after = [clipsBefore[0], { ...clipsBefore[1], endMs: 3500, speed: 2 }];
		const [faster] = rippleAnnotationRegions([region], clipsBefore, after);
		expect(faster).toMatchObject({ startMs: 2000, endMs: 3500 });
		expect(faster.mask?.keyframes.size.map((key) => key.timeMs)).toEqual([0, 1500]);
	});
});
