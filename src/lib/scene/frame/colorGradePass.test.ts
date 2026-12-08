import { extractAttributesFromGpuProgram, extractStructAndGroups } from "pixi.js";
import { describe, expect, it } from "vitest";
import { GLSL_FRAGMENT, WGSL_SOURCE } from "./colorGradePass";

/** The constants of every grading step; both shaders must use all of them. */
const SHARED_CONSTANTS = [
	"0.1031",
	"33.33",
	"0.10 * temperature",
	"0.04 * tint",
	"0.07 * tint",
	"0.2126, 0.7152, 0.0722",
	"smoothstep(0.2, 0.65,",
	"smoothstep(0.35, 0.8,",
	"-0.06, 0.02, 0.08",
	"0.08, 0.02, -0.06",
	"0.18 * fade",
	"0.09 * fade",
	"vignette * 0.65 * smoothstep(0.5, 1.5, r)",
	"seed * 17.0, seed * 29.0",
	"0.25 + 0.75 * (1.0 - abs(2.0 * gradedLuma - 1.0))",
	"grain * 0.35 * response",
];

describe("color grade shaders", () => {
	it.each(SHARED_CONSTANTS)("both use %s", (constant) => {
		expect(GLSL_FRAGMENT).toContain(constant);
		expect(WGSL_SOURCE).toContain(constant);
	});

	it("work on straight color and premultiply the result again", () => {
		expect(GLSL_FRAGMENT).toContain("color.rgb / color.a");
		expect(GLSL_FRAGMENT).toContain("* color.a, color.a)");
		expect(WGSL_SOURCE).toContain("color.rgb / color.a");
		expect(WGSL_SOURCE).toContain("* color.a, color.a)");
	});

	it("bind the uniform group by its resource name", () => {
		const { groups, structs } = extractStructAndGroups(WGSL_SOURCE);
		expect(groups).toContainEqual(
			expect.objectContaining({ group: 1, binding: 0, name: "colorGradeUniforms" }),
		);
		expect(structs.find((struct) => struct.name === "ColorGradeUniforms")?.members).toEqual({
			uColorAdjustA: "vec4<f32>",
			uColorAdjustB: "vec4<f32>",
			uGrainParams: "vec4<f32>",
			uFrame: "vec4<f32>",
		});
	});

	it("declare the vertex position so Pixi can build the WebGPU vertex layout", () => {
		const attributes = extractAttributesFromGpuProgram({
			source: WGSL_SOURCE,
			entryPoint: "mainVertex",
		});
		expect(attributes.aPosition).toMatchObject({ location: 0, format: "float32x2" });
	});
});
