import { defaultFilterVert, Filter, GlProgram, GpuProgram, UniformGroup } from "pixi.js";
import {
	type ColorGrade,
	getColorGradeGrainCellScale,
	getColorGradeGrainSeed,
	getColorGradeUniforms,
} from "@/lib/scene/frame/colorGrade";

// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/shaders/color-grade.wgsl
// The math must stay in sync with `gradeColor` in colorGrade.ts and between the two shaders below.
// Vignette and grain use the position in the output frame (the canvas), not in the recording, so
// the grade stays put while the camera zooms and looks the same at every output size.

export const GLSL_FRAGMENT = `in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;

uniform vec4 uColorAdjustA;
uniform vec4 uColorAdjustB;
uniform vec4 uGrainParams;
uniform vec4 uFrame;

float grainHash(vec2 p) {
	vec3 p3 = fract(vec3(p.x, p.y, p.x) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}

void main(void) {
	vec4 color = texture(uTexture, vTextureCoord);
	if (color.a <= 0.0) {
		finalColor = color;
		return;
	}

	float exposure = uColorAdjustA.x;
	float contrast = uColorAdjustA.y;
	float saturation = uColorAdjustA.z;
	float temperature = uColorAdjustA.w;
	float tint = uColorAdjustB.x;
	float fade = uColorAdjustB.y;
	float splitTone = uColorAdjustB.z;
	float vignette = uColorAdjustB.w;
	float grain = uGrainParams.x;

	vec3 rgb = color.rgb / color.a;
	rgb *= exp2(exposure);
	rgb *= vec3(1.0 + 0.10 * temperature + 0.04 * tint, 1.0 - 0.07 * tint, 1.0 - 0.10 * temperature + 0.04 * tint);
	rgb = (rgb - vec3(0.5)) * (1.0 + contrast) + vec3(0.5);

	float luma = dot(clamp(rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
	rgb = mix(vec3(luma), rgb, 1.0 + saturation);

	float shadowW = 1.0 - smoothstep(0.2, 0.65, luma);
	float highlightW = smoothstep(0.35, 0.8, luma);
	rgb += splitTone * (shadowW * vec3(-0.06, 0.02, 0.08) + highlightW * vec3(0.08, 0.02, -0.06));

	rgb = rgb * (1.0 - 0.18 * fade) + vec3(0.09 * fade);

	vec2 framePos = vTextureCoord * uInputSize.xy + uOutputFrame.xy;
	if (vignette > 0.0) {
		float r = length((framePos / uFrame.xy - vec2(0.5)) * 2.0);
		rgb *= 1.0 - vignette * 0.65 * smoothstep(0.5, 1.5, r);
	}

	if (grain > 0.0) {
		float seed = uGrainParams.y;
		float noise = grainHash(floor(framePos * uFrame.z) + vec2(seed * 17.0, seed * 29.0));
		float gradedLuma = dot(clamp(rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
		float response = 0.25 + 0.75 * (1.0 - abs(2.0 * gradedLuma - 1.0));
		rgb += (noise - 0.5) * grain * 0.35 * response;
	}

	finalColor = vec4(clamp(rgb, 0.0, 1.0) * color.a, color.a);
}
`;

export const WGSL_SOURCE = `struct GlobalFilterUniforms {
	uInputSize: vec4<f32>,
	uInputPixel: vec4<f32>,
	uInputClamp: vec4<f32>,
	uOutputFrame: vec4<f32>,
	uGlobalFrame: vec4<f32>,
	uOutputTexture: vec4<f32>,
};

struct ColorGradeUniforms {
	uColorAdjustA: vec4<f32>,
	uColorAdjustB: vec4<f32>,
	uGrainParams: vec4<f32>,
	uFrame: vec4<f32>,
};

@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
@group(1) @binding(0) var<uniform> colorGradeUniforms: ColorGradeUniforms;

struct VSOutput {
	@builtin(position) position: vec4<f32>,
	@location(0) uv: vec2<f32>,
};

@vertex
fn mainVertex(
	@location(0) aPosition: vec2<f32>,
) -> VSOutput {
	var position = aPosition * gfu.uOutputFrame.zw + gfu.uOutputFrame.xy;
	position.x = position.x * (2.0 / gfu.uOutputTexture.x) - 1.0;
	position.y = position.y * (2.0 * gfu.uOutputTexture.z / gfu.uOutputTexture.y) - gfu.uOutputTexture.z;
	return VSOutput(vec4<f32>(position, 0.0, 1.0), aPosition * (gfu.uOutputFrame.zw * gfu.uInputSize.zw));
}

fn grainHash(p: vec2<f32>) -> f32 {
	var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}

@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
	let color = textureSample(uTexture, uSampler, uv);
	if (color.a <= 0.0) {
		return color;
	}

	let u = colorGradeUniforms;
	let exposure = u.uColorAdjustA.x;
	let contrast = u.uColorAdjustA.y;
	let saturation = u.uColorAdjustA.z;
	let temperature = u.uColorAdjustA.w;
	let tint = u.uColorAdjustB.x;
	let fade = u.uColorAdjustB.y;
	let splitTone = u.uColorAdjustB.z;
	let vignette = u.uColorAdjustB.w;
	let grain = u.uGrainParams.x;

	var rgb = color.rgb / color.a;
	rgb = rgb * exp2(exposure);
	rgb = rgb * vec3<f32>(1.0 + 0.10 * temperature + 0.04 * tint, 1.0 - 0.07 * tint, 1.0 - 0.10 * temperature + 0.04 * tint);
	rgb = (rgb - vec3<f32>(0.5)) * (1.0 + contrast) + vec3<f32>(0.5);

	let luma = dot(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
	rgb = mix(vec3<f32>(luma), rgb, 1.0 + saturation);

	let shadowW = 1.0 - smoothstep(0.2, 0.65, luma);
	let highlightW = smoothstep(0.35, 0.8, luma);
	rgb += splitTone * (shadowW * vec3<f32>(-0.06, 0.02, 0.08) + highlightW * vec3<f32>(0.08, 0.02, -0.06));

	rgb = rgb * (1.0 - 0.18 * fade) + vec3<f32>(0.09 * fade);

	let framePos = uv * gfu.uInputSize.xy + gfu.uOutputFrame.xy;
	if (vignette > 0.0) {
		let r = length((framePos / u.uFrame.xy - vec2<f32>(0.5)) * 2.0);
		rgb = rgb * (1.0 - vignette * 0.65 * smoothstep(0.5, 1.5, r));
	}

	if (grain > 0.0) {
		let seed = u.uGrainParams.y;
		let noise = grainHash(floor(framePos * u.uFrame.z) + vec2<f32>(seed * 17.0, seed * 29.0));
		let gradedLuma = dot(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(0.2126, 0.7152, 0.0722));
		let response = 0.25 + 0.75 * (1.0 - abs(2.0 * gradedLuma - 1.0));
		rgb += (noise - 0.5) * grain * 0.35 * response;
	}

	return vec4<f32>(clamp(rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * color.a, color.a);
}
`;

type ColorGradeUniformValues = {
	uColorAdjustA: Float32Array;
	uColorAdjustB: Float32Array;
	uGrainParams: Float32Array;
	uFrame: Float32Array;
};

/**
 * Color grade of the screen recording. `filter` must be the last filter of the outermost
 * filtered container of the recording, so its input maps 1:1 onto the canvas (see `framePos`).
 * Wraps the Pixi filter instead of extending it so importing this module never touches Pixi.
 */
export class ColorGradePass {
	readonly filter: Filter;
	private readonly uniformGroup: UniformGroup;

	constructor() {
		this.uniformGroup = new UniformGroup({
			uColorAdjustA: { value: new Float32Array(4), type: "vec4<f32>" },
			uColorAdjustB: { value: new Float32Array(4), type: "vec4<f32>" },
			uGrainParams: { value: new Float32Array(4), type: "vec4<f32>" },
			uFrame: { value: new Float32Array([1, 1, 1, 0]), type: "vec4<f32>" },
		});
		this.filter = new Filter({
			glProgram: GlProgram.from({
				vertex: defaultFilterVert,
				fragment: GLSL_FRAGMENT,
				name: "color-grade-filter",
				// The grain hash needs full float precision.
				preferredFragmentPrecision: "highp",
			}),
			gpuProgram: GpuProgram.from({
				vertex: { source: WGSL_SOURCE, entryPoint: "mainVertex" },
				fragment: { source: WGSL_SOURCE, entryPoint: "mainFragment" },
			}),
			resources: { colorGradeUniforms: this.uniformGroup },
			// Match the canvas resolution so a graded preview stays as sharp as an ungraded one.
			resolution: "inherit",
		});
	}

	/**
	 * Sets the grade for one frame.
	 *
	 * @param grade - The grade; must be active (see `getColorGradeUniforms`).
	 * @param frame - Output frame size in canvas (CSS) pixels.
	 * @param timeMs - Timeline time of the frame, for the grain seed.
	 * @returns false when the grade changes nothing and the filter should be detached.
	 */
	update(grade: ColorGrade, frame: { width: number; height: number }, timeMs: number): boolean {
		const uniforms = getColorGradeUniforms(grade);
		if (!uniforms) return false;
		const values = this.uniformGroup.uniforms as ColorGradeUniformValues;
		values.uColorAdjustA.set(uniforms.adjustA);
		values.uColorAdjustB.set(uniforms.adjustB);
		values.uGrainParams[0] = uniforms.grain;
		values.uGrainParams[1] = getColorGradeGrainSeed(timeMs);
		const width = Math.max(1, frame.width);
		const height = Math.max(1, frame.height);
		values.uFrame[0] = width;
		values.uFrame[1] = height;
		values.uFrame[2] = getColorGradeGrainCellScale(width, height);
		this.uniformGroup.update();
		return true;
	}

	destroy(): void {
		this.filter.destroy();
	}
}
