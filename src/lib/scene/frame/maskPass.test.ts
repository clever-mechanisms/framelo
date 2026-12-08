import { extractAttributesFromGpuProgram, extractStructAndGroups, type Filter } from "pixi.js";
import { describe, expect, it, vi } from "vitest";
import { createAnnotationMask, prepareAnnotationMasks } from "@/lib/scene/frame/annotationMask";
import { type AnnotationRegion, DEFAULT_ANNOTATION_STYLE } from "@/lib/scene/model/annotations";
import {
	AnnotationMaskPasses,
	getMaskFrameGeometry,
	getMaskPassUniforms,
	MASK_GLSL_FRAGMENT,
	MASK_PASS_MODE,
	MASK_WGSL_SOURCE,
} from "./maskPass";

/** Cap's mask.wgsl math; both shaders must use all of it. */
const SHARED_MATH = [
	"abs(uv - ",
	"min(max(delta.x, delta.y), 0.0)",
	"uMaskParams.x, 1e-4)",
	"smoothstep(0.0, edge, -sdf)",
	"floor((p - grid) / cell) * cell + cell * 0.5 + grid",
	"(coord + 0.5) * ",
	"j <= 12",
	"i <= 12",
	"/ 4.0",
	"exp(-0.5 * distanceX * distanceX)",
	"exp(-0.5 * distanceY * distanceY)",
	"effectSize / 12.0",
	"color / weightSum",
	"effect.rgb / effect.a",
	"rgb * base.a, base.a",
];

function region(overrides: Partial<AnnotationRegion>): AnnotationRegion {
	return {
		id: "mask",
		startMs: 0,
		endMs: 1000,
		type: "blur",
		content: "",
		position: { x: 10, y: 10 },
		size: { width: 20, height: 20 },
		style: { ...DEFAULT_ANNOTATION_STYLE },
		zIndex: 1,
		...overrides,
	};
}

const GEOMETRY = getMaskFrameGeometry(
	{ width: 1920, height: 1080 },
	{ x: 0, y: 0, width: 1920, height: 1080 },
	{ appliedScale: 1, x: 0, y: 0 },
);

describe("mask shaders", () => {
	it.each(SHARED_MATH)("both use %s", (snippet) => {
		expect(MASK_GLSL_FRAGMENT).toContain(snippet);
		expect(MASK_WGSL_SOURCE).toContain(snippet);
	});

	it("bind the uniform group by its resource name", () => {
		const { groups, structs } = extractStructAndGroups(MASK_WGSL_SOURCE);
		expect(groups).toContainEqual(
			expect.objectContaining({ group: 1, binding: 0, name: "maskUniforms" }),
		);
		expect(structs.find((struct) => struct.name === "MaskUniforms")?.members).toEqual({
			uMaskRect: "vec4<f32>",
			uMaskParams: "vec4<f32>",
			uMaskFrame: "vec4<f32>",
			uMaskGrid: "vec4<f32>",
		});
		for (const name of ["uMaskRect", "uMaskParams", "uMaskFrame", "uMaskGrid"]) {
			expect(MASK_GLSL_FRAGMENT).toContain(`uniform vec4 ${name};`);
		}
	});

	it("declare the vertex position so Pixi can build the WebGPU vertex layout", () => {
		const attributes = extractAttributesFromGpuProgram({
			source: MASK_WGSL_SOURCE,
			entryPoint: "mainVertex",
		});
		expect(attributes.aPosition).toMatchObject({ location: 0, format: "float32x2" });
	});

	it("only sample with explicit levels in WGSL (non-uniform control flow)", () => {
		expect(MASK_WGSL_SOURCE).not.toMatch(/textureSample\(/);
	});

	it("use only GLSL ES 1.00 built-ins so WebGL1 renderers compile them", () => {
		expect(MASK_GLSL_FRAGMENT).not.toMatch(/textureSize|texelFetch|textureLod|ivec2/);
	});
});

describe("mask pass uniforms", () => {
	it("pack Cap's rect, feather, effect size and mode", () => {
		const [pixelate, blur] = prepareAnnotationMasks(
			[
				region({ id: "p", mask: { ...createAnnotationMask("pixelate"), amount: 24 } }),
				region({ id: "b", zIndex: 2, mask: createAnnotationMask("blur") }),
			],
			500,
			GEOMETRY,
		);
		const uniforms = getMaskPassUniforms(pixelate, { width: 1920, height: 1080 });
		// 10% / 20% of the recording: center and size are both 0.2 of the frame.
		for (const value of uniforms.rect) expect(value).toBeCloseTo(0.2);
		expect(uniforms.params[1]).toBeCloseTo(24);
		expect(uniforms.params[2]).toBe(MASK_PASS_MODE.pixelate);
		expect(uniforms.frame).toEqual([1920, 1080, 0, 0]);
		expect(getMaskPassUniforms(blur, { width: 1920, height: 1080 }).params[2]).toBe(
			MASK_PASS_MODE.blur,
		);
	});

	it("create one filter per pixel mask and keep the list while the count holds", () => {
		const created: Array<{ filter: Filter; set: ReturnType<typeof vi.fn> }> = [];
		const passes = new AnnotationMaskPasses(() => {
			const pass = { filter: {} as Filter, set: vi.fn(), destroy: vi.fn() };
			created.push(pass);
			return pass;
		});
		const regions = [
			region({ id: "p", mask: createAnnotationMask("pixelate") }),
			region({ id: "s", mask: createAnnotationMask("spotlight") }),
			region({ id: "late", startMs: 600, mask: createAnnotationMask("blur") }),
		];
		expect(passes.sync(regions, 100, GEOMETRY)).toBe(true);
		expect(passes.filters).toHaveLength(1);
		expect(passes.sync(regions, 200, GEOMETRY)).toBe(false);
		expect(passes.sync(regions, 700, GEOMETRY)).toBe(true);
		expect(passes.filters).toHaveLength(2);
		expect(created).toHaveLength(2);
		expect(created[1].set).toHaveBeenCalledWith(
			expect.objectContaining({ id: "late", effect: "blur" }),
			{ width: 1920, height: 1080 },
		);
		expect(passes.sync([], 700, GEOMETRY)).toBe(true);
		expect(passes.filters).toEqual([]);
		// Passes are reused, never rebuilt per frame.
		passes.sync(regions, 700, GEOMETRY);
		expect(created).toHaveLength(2);
		passes.destroy();
	});
});
