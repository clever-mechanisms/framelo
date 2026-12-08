import {
	defaultFilterVert,
	Filter,
	type FilterSystem,
	GlProgram,
	GpuProgram,
	type RenderSurface,
	type Texture,
	UniformGroup,
} from "pixi.js";
import {
	isSensitiveMaskEffect,
	type MaskFrameGeometry,
	type PreparedMask,
	prepareAnnotationMasks,
} from "@/lib/scene/frame/annotationMask";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";

// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/shaders/mask.wgsl
// Rect SDF with a smoothstep feather, pixelate by sampling cell centers, and Cap's gaussian
// (25 taps per axis, w = exp(-0.5 (i/4)^2), step = radius / 12). Cap blurs in two separable
// passes; this runs the same 25x25 kernel in one pass, which gives the same result inside the
// rectangle (bilinear sampling is separable too) without an extra render target.
//
// Positions are frame pixels: `p = vTextureCoord * uInputSize.xy + bounds origin`. Pixi only
// passes the bounds origin to the last filter of a chain (uOutputFrame), so `apply` copies it
// into uMaskFrame.zw for every pass. The video is premultiplied and its rounded corners are
// transparent, so the effect keeps the source alpha, like Cap's `vec4(effect.rgb, base.a)`.
//
// The GLSL sticks to GLSL ES 1.00 built-ins (no textureSize/texelFetch/textureLod) because Pixi
// may run on WebGL1 (software GL in headless export); the pixelate cell center is fetched by
// sampling the exact texel center, which equals Cap's textureLoad.
//
// The math must stay in sync between the two shaders below.

export const MASK_GLSL_FRAGMENT = `in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uInputPixel;
uniform vec4 uInputClamp;

uniform vec4 uMaskRect;
uniform vec4 uMaskParams;
uniform vec4 uMaskFrame;
uniform vec4 uMaskGrid;

float rectMask(vec2 uv) {
	vec2 halfSize = uMaskRect.zw * 0.5;
	vec2 delta = abs(uv - uMaskRect.xy) - halfSize;
	float outsideDist = length(max(delta, vec2(0.0)));
	float insideDist = min(max(delta.x, delta.y), 0.0);
	float sdf = outsideDist + insideDist;
	float edge = max(uMaskParams.x, 1e-4);
	return clamp(smoothstep(0.0, edge, -sdf), 0.0, 1.0);
}

vec2 pixelToInputUv(vec2 p) {
	return clamp((p - uMaskFrame.zw) * uInputSize.zw, uInputClamp.xy, uInputClamp.zw);
}

vec4 withBaseAlpha(vec4 effect, vec4 base) {
	vec3 rgb = effect.a > 0.0 ? effect.rgb / effect.a : vec3(0.0);
	return vec4(rgb * base.a, base.a);
}

void main(void) {
	vec4 base = texture(uTexture, vTextureCoord);
	vec2 p = vTextureCoord * uInputSize.xy + uMaskFrame.zw;
	float mask = rectMask(p / uMaskFrame.xy);
	if (mask <= 0.0) {
		finalColor = base;
		return;
	}

	float effectSize = max(uMaskParams.y, 1.0);
	vec4 effect;
	if (uMaskParams.z < 0.5) {
		vec2 cell = vec2(effectSize);
		vec2 grid = uMaskGrid.xy;
		vec2 snapped = floor((p - grid) / cell) * cell + cell * 0.5 + grid;
		vec2 size = uInputPixel.xy;
		vec2 coord = clamp(floor(pixelToInputUv(snapped) * size), vec2(0.0), size - vec2(1.0));
		effect = texture(uTexture, (coord + 0.5) * uInputPixel.zw);
	} else {
		vec2 stepPx = vec2(effectSize / 12.0);
		vec4 color = vec4(0.0);
		float weightSum = 0.0;
		for (int j = -12; j <= 12; j++) {
			float distanceY = float(j) / 4.0;
			float weightY = exp(-0.5 * distanceY * distanceY);
			for (int i = -12; i <= 12; i++) {
				float distanceX = float(i) / 4.0;
				float weight = exp(-0.5 * distanceX * distanceX) * weightY;
				color += texture(uTexture, pixelToInputUv(p + vec2(float(i), float(j)) * stepPx)) * weight;
				weightSum += weight;
			}
		}
		effect = color / weightSum;
	}

	finalColor = mix(base, withBaseAlpha(effect, base), mask);
}
`;

export const MASK_WGSL_SOURCE = `struct GlobalFilterUniforms {
	uInputSize: vec4<f32>,
	uInputPixel: vec4<f32>,
	uInputClamp: vec4<f32>,
	uOutputFrame: vec4<f32>,
	uGlobalFrame: vec4<f32>,
	uOutputTexture: vec4<f32>,
};

struct MaskUniforms {
	uMaskRect: vec4<f32>,
	uMaskParams: vec4<f32>,
	uMaskFrame: vec4<f32>,
	uMaskGrid: vec4<f32>,
};

@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
@group(1) @binding(0) var<uniform> maskUniforms: MaskUniforms;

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

fn rectMask(uv: vec2<f32>) -> f32 {
	let halfSize = maskUniforms.uMaskRect.zw * 0.5;
	let delta = abs(uv - maskUniforms.uMaskRect.xy) - halfSize;
	let outsideDist = length(max(delta, vec2<f32>(0.0)));
	let insideDist = min(max(delta.x, delta.y), 0.0);
	let sdf = outsideDist + insideDist;
	let edge = max(maskUniforms.uMaskParams.x, 1e-4);
	return clamp(smoothstep(0.0, edge, -sdf), 0.0, 1.0);
}

fn pixelToInputUv(p: vec2<f32>) -> vec2<f32> {
	return clamp((p - maskUniforms.uMaskFrame.zw) * gfu.uInputSize.zw, gfu.uInputClamp.xy, gfu.uInputClamp.zw);
}

fn withBaseAlpha(effect: vec4<f32>, base: vec4<f32>) -> vec4<f32> {
	var rgb = vec3<f32>(0.0);
	if (effect.a > 0.0) {
		rgb = effect.rgb / effect.a;
	}
	return vec4<f32>(rgb * base.a, base.a);
}

@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
	let base = textureSampleLevel(uTexture, uSampler, uv, 0.0);
	let p = uv * gfu.uInputSize.xy + maskUniforms.uMaskFrame.zw;
	let mask = rectMask(p / maskUniforms.uMaskFrame.xy);
	if (mask <= 0.0) {
		return base;
	}

	let effectSize = max(maskUniforms.uMaskParams.y, 1.0);
	var effect: vec4<f32>;
	if (maskUniforms.uMaskParams.z < 0.5) {
		let cell = vec2<f32>(effectSize);
		let grid = maskUniforms.uMaskGrid.xy;
		let snapped = floor((p - grid) / cell) * cell + cell * 0.5 + grid;
		let size = gfu.uInputPixel.xy;
		let coord = clamp(floor(pixelToInputUv(snapped) * size), vec2<f32>(0.0), size - vec2<f32>(1.0));
		effect = textureSampleLevel(uTexture, uSampler, (coord + 0.5) * gfu.uInputPixel.zw, 0.0);
	} else {
		let stepPx = vec2<f32>(effectSize / 12.0);
		var color = vec4<f32>(0.0);
		var weightSum = 0.0;
		for (var j = -12; j <= 12; j++) {
			let distanceY = f32(j) / 4.0;
			let weightY = exp(-0.5 * distanceY * distanceY);
			for (var i = -12; i <= 12; i++) {
				let distanceX = f32(i) / 4.0;
				let weight = exp(-0.5 * distanceX * distanceX) * weightY;
				color += textureSampleLevel(uTexture, uSampler, pixelToInputUv(p + vec2<f32>(f32(i), f32(j)) * stepPx), 0.0) * weight;
				weightSum += weight;
			}
		}
		effect = color / weightSum;
	}

	return mix(base, withBaseAlpha(effect, base), mask);
}
`;

/** uMaskParams.z: which effect the pass draws. */
export const MASK_PASS_MODE = { pixelate: 0, blur: 1 } as const;

type MaskUniformValues = {
	uMaskRect: Float32Array;
	uMaskParams: Float32Array;
	uMaskFrame: Float32Array;
	uMaskGrid: Float32Array;
};

/** The uniform values of one pixel mask, in frame pixels / frame uv. */
export function getMaskPassUniforms(
	mask: PreparedMask,
	frame: { width: number; height: number },
): { rect: number[]; params: number[]; frame: number[]; grid: number[] } {
	return {
		rect: [mask.center.x, mask.center.y, mask.size.x, mask.size.y],
		params: [
			mask.feather,
			mask.effectSize,
			mask.effect === "blur" ? MASK_PASS_MODE.blur : MASK_PASS_MODE.pixelate,
			0,
		],
		frame: [Math.max(1, frame.width), Math.max(1, frame.height), 0, 0],
		grid: [mask.gridOrigin.x, mask.gridOrigin.y, 0, 0],
	};
}

type ActiveFilterData = { bounds?: { minX: number; minY: number } };

/** One filter and its uniforms (a seam so the pass bookkeeping is testable without WebGL). */
export interface MaskFilterPassLike {
	readonly filter: Filter;
	set(mask: PreparedMask, frame: { width: number; height: number }): void;
	destroy(): void;
}

class MaskFilterPass implements MaskFilterPassLike {
	readonly filter: Filter;
	private readonly uniformGroup: UniformGroup;

	constructor() {
		this.uniformGroup = new UniformGroup({
			uMaskRect: { value: new Float32Array(4), type: "vec4<f32>" },
			uMaskParams: { value: new Float32Array(4), type: "vec4<f32>" },
			uMaskFrame: { value: new Float32Array([1, 1, 0, 0]), type: "vec4<f32>" },
			uMaskGrid: { value: new Float32Array(4), type: "vec4<f32>" },
		});
		const filter = new Filter({
			glProgram: GlProgram.from({
				vertex: defaultFilterVert,
				fragment: MASK_GLSL_FRAGMENT,
				name: "annotation-mask-filter",
				preferredFragmentPrecision: "highp",
			}),
			gpuProgram: GpuProgram.from({
				vertex: { source: MASK_WGSL_SOURCE, entryPoint: "mainVertex" },
				fragment: { source: MASK_WGSL_SOURCE, entryPoint: "mainFragment" },
			}),
			resources: { maskUniforms: this.uniformGroup },
			resolution: "inherit",
		});
		const values = this.uniformGroup.uniforms as MaskUniformValues;
		filter.apply = (
			filterManager: FilterSystem,
			input: Texture,
			output: RenderSurface,
			clearMode: boolean,
		) => {
			// Non-final passes of a filter chain get uOutputFrame.xy = 0; hand every pass the
			// real bounds origin so frame positions stay right wherever the mask sits in the chain.
			const bounds = (filterManager as unknown as { _activeFilterData?: ActiveFilterData })
				._activeFilterData?.bounds;
			values.uMaskFrame[2] = bounds?.minX ?? 0;
			values.uMaskFrame[3] = bounds?.minY ?? 0;
			this.uniformGroup.update();
			filterManager.applyFilter(filter, input, output, clearMode);
		};
		this.filter = filter;
	}

	set(mask: PreparedMask, frame: { width: number; height: number }): void {
		const uniforms = getMaskPassUniforms(mask, frame);
		const values = this.uniformGroup.uniforms as MaskUniformValues;
		values.uMaskRect.set(uniforms.rect);
		values.uMaskParams.set(uniforms.params);
		values.uMaskFrame[0] = uniforms.frame[0];
		values.uMaskFrame[1] = uniforms.frame[1];
		values.uMaskGrid.set(uniforms.grid);
		this.uniformGroup.update();
	}

	destroy(): void {
		this.filter.destroy();
	}
}

/**
 * One Pixi filter per active pixelate / soft-blur mask, applied in order like Cap's mask layers.
 * Attach `update`'s result to the recording's filtered container (before the color grade).
 * Filters are created on first use, so importing this module never builds a shader.
 */
export class AnnotationMaskPasses {
	private readonly passes: MaskFilterPassLike[] = [];
	private active: Filter[] = [];

	constructor(
		private readonly createPass: () => MaskFilterPassLike = () => new MaskFilterPass(),
	) {}

	/**
	 * Sets this frame's masks.
	 *
	 * @param masks - From `prepareAnnotationMasks`; spotlights are skipped (drawn elsewhere).
	 * @param frame - Output frame size, in the same pixels as the masks.
	 * @returns The filters for this frame; the same array while the mask count holds.
	 */
	update(masks: readonly PreparedMask[], frame: { width: number; height: number }): Filter[] {
		const pixelMasks = masks.filter((mask) => isSensitiveMaskEffect(mask.effect));
		while (this.passes.length < pixelMasks.length) {
			this.passes.push(this.createPass());
		}
		pixelMasks.forEach((mask, index) => this.passes[index].set(mask, frame));
		if (this.active.length !== pixelMasks.length) {
			this.active = this.passes.slice(0, pixelMasks.length).map((pass) => pass.filter);
		}
		return this.active;
	}

	get filters(): Filter[] {
		return this.active;
	}

	/**
	 * Prepares the pixel masks of `annotations` at `timeMs` for one rendered frame.
	 *
	 * @returns true when the filter list changed and the container's filters must be reset.
	 */
	sync(
		annotations: readonly AnnotationRegion[],
		timeMs: number,
		geometry: MaskFrameGeometry,
	): boolean {
		const previous = this.active;
		this.update(prepareAnnotationMasks(annotations, timeMs, geometry), {
			width: geometry.frameWidth,
			height: geometry.frameHeight,
		});
		return previous !== this.active;
	}

	destroy(): void {
		for (const pass of this.passes) pass.destroy();
		this.passes.length = 0;
		this.active = [];
	}
}

/** Mask geometry from a renderer's screen, recording rectangle and applied camera. */
export function getMaskFrameGeometry(
	screen: { width: number; height: number },
	recordingRect: { x: number; y: number; width: number; height: number },
	camera: { appliedScale: number; x: number; y: number },
): MaskFrameGeometry {
	return {
		frameWidth: screen.width,
		frameHeight: screen.height,
		recordingRect,
		camera: { scale: camera.appliedScale, x: camera.x, y: camera.y },
	};
}
