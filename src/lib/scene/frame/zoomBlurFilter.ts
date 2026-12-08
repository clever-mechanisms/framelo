import { defaultFilterVert, Filter, GlProgram, GpuProgram, UniformGroup } from "pixi.js";

// The radial kernel is pixi-filters' ZoomBlurFilter (MIT, Copyright (c) 2013-2025 Mathew Groves,
// Chad Engler): 13 dithered taps toward the center with 4(p - p²) weights, which is also Cap's.
// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0):
// crates/rendering/src/shaders/composite-video-frame.wgsl (MAX_ZOOM_RAY_UV, the ray cap).
//
// Pixi's ray is (center - pixel) * strength, so it grows without bound toward the card's far
// edges and a fast, deep zoom streaks across a large part of the frame. Cap caps the ray at
// MAX_ZOOM_RAY_UV of the card (its UV, each axis divided by the card's own size). `cardSize`
// carries the card in filter pixels; zero turns the cap off (the legacy zoom engine).
// `getZoomBlurRay` mirrors the shader math; keep the three in sync.

/** Cap's longest radial blur ray, in card UV. */
export const MAX_ZOOM_RAY_UV = 0.1;
const KERNEL_SIZE = 13;

/**
 * The ray (filter px) the radial blur samples along from `point`: Cap's
 * `dir / |dir| * min(|dir| * min(strength, 1), MAX_ZOOM_RAY_UV)` with `dir` in card UV.
 * Without a card size it is Pixi's uncapped `(center - point) * strength`.
 */
export function getZoomBlurRay(
	point: { x: number; y: number },
	center: { x: number; y: number },
	strength: number,
	cardSize?: { width: number; height: number } | null,
): { x: number; y: number } {
	const dx = center.x - point.x;
	const dy = center.y - point.y;
	if (!cardSize || cardSize.width <= 0 || cardSize.height <= 0) {
		return { x: dx * strength, y: dy * strength };
	}
	const distUv = Math.hypot(dx / cardSize.width, dy / cardSize.height);
	if (distUv < 1e-4) return { x: 0, y: 0 };
	const factor = Math.min(distUv * Math.min(strength, 1), MAX_ZOOM_RAY_UV) / distUv;
	return { x: dx * factor, y: dy * factor };
}

const GLSL_FRAGMENT = `in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform float uStrength;
uniform vec2 uCenter;
uniform vec2 uCardSize;

const float MAX_KERNEL_SIZE = ${KERNEL_SIZE.toFixed(1)};
const float MAX_ZOOM_RAY_UV = ${MAX_ZOOM_RAY_UV.toFixed(2)};

highp float rand(vec2 co, float seed) {
	const highp float a = 12.9898, b = 78.233, c = 43758.5453;
	highp float dt = dot(co + seed, vec2(a, b)), sn = mod(dt, 3.14159);
	return fract(sin(sn) * c + seed);
}

void main(void) {
	vec2 dir = uCenter / uInputSize.xy - vTextureCoord;
	float factor = uStrength;
	if (uCardSize.x > 0.0 && uCardSize.y > 0.0) {
		float distUv = length(dir * uInputSize.xy / uCardSize);
		factor = distUv < 1e-4 ? 0.0 : min(distUv * min(uStrength, 1.0), MAX_ZOOM_RAY_UV) / distUv;
	}
	dir *= factor;

	float offset = rand(vTextureCoord, 0.0);
	float total = 0.0;
	vec4 color = vec4(0.0);
	for (float t = 0.0; t < MAX_KERNEL_SIZE; t++) {
		float percent = (t + offset) / MAX_KERNEL_SIZE;
		float weight = 4.0 * (percent - percent * percent);
		color += texture(uTexture, vTextureCoord + dir * percent) * weight;
		total += weight;
	}
	finalColor = color / total;
}
`;

const WGSL_SOURCE = `struct GlobalFilterUniforms {
	uInputSize: vec4<f32>,
	uInputPixel: vec4<f32>,
	uInputClamp: vec4<f32>,
	uOutputFrame: vec4<f32>,
	uGlobalFrame: vec4<f32>,
	uOutputTexture: vec4<f32>,
};

struct ZoomBlurUniforms {
	uStrength: f32,
	uCenter: vec2<f32>,
	uCardSize: vec2<f32>,
};

@group(0) @binding(0) var<uniform> gfu: GlobalFilterUniforms;
@group(0) @binding(1) var uTexture: texture_2d<f32>;
@group(0) @binding(2) var uSampler: sampler;
@group(1) @binding(0) var<uniform> zoomBlurUniforms: ZoomBlurUniforms;

const MAX_KERNEL_SIZE: f32 = ${KERNEL_SIZE.toFixed(1)};
const MAX_ZOOM_RAY_UV: f32 = ${MAX_ZOOM_RAY_UV.toFixed(2)};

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

fn modulo(x: f32, y: f32) -> f32 {
	return x - y * floor(x / y);
}

fn rand(co: vec2<f32>, seed: f32) -> f32 {
	let dt: f32 = dot(co + seed, vec2<f32>(12.9898, 78.233));
	let sn: f32 = modulo(dt, 3.14159);
	return fract(sin(sn) * 43758.5453 + seed);
}

@fragment
fn mainFragment(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
	let u = zoomBlurUniforms;
	var dir = u.uCenter / gfu.uInputSize.xy - uv;
	var factor = u.uStrength;
	if (u.uCardSize.x > 0.0 && u.uCardSize.y > 0.0) {
		let distUv = length(dir * gfu.uInputSize.xy / u.uCardSize);
		factor = select(min(distUv * min(u.uStrength, 1.0), MAX_ZOOM_RAY_UV) / distUv, 0.0, distUv < 1e-4);
	}
	dir = dir * factor;

	let offset = rand(uv, 0.0);
	var total: f32 = 0.0;
	var color = vec4<f32>(0.0);
	for (var t = 0.0; t < MAX_KERNEL_SIZE; t += 1.0) {
		let percent = (t + offset) / MAX_KERNEL_SIZE;
		let weight = 4.0 * (percent - percent * percent);
		color += textureSample(uTexture, uSampler, uv + dir * percent) * weight;
		total += weight;
	}
	return color / total;
}
`;

type ZoomBlurUniformValues = {
	uStrength: number;
	uCenter: { x: number; y: number };
	uCardSize: { x: number; y: number };
};

/**
 * Radial zoom blur toward `center` (filter px) with Cap's ray cap. Same uniforms and kernel as
 * pixi-filters' ZoomBlurFilter with no inner/outer radius, plus `cardSize`.
 */
export class ZoomBlurFilter extends Filter {
	private readonly zoomUniforms: UniformGroup;

	constructor(options: { strength?: number } = {}) {
		const zoomUniforms = new UniformGroup({
			uStrength: { value: options.strength ?? 0, type: "f32" },
			uCenter: { value: { x: 0, y: 0 }, type: "vec2<f32>" },
			uCardSize: { value: { x: 0, y: 0 }, type: "vec2<f32>" },
		});
		super({
			glProgram: GlProgram.from({
				vertex: defaultFilterVert,
				fragment: GLSL_FRAGMENT,
				name: "capped-zoom-blur-filter",
				preferredFragmentPrecision: "highp",
			}),
			gpuProgram: GpuProgram.from({
				vertex: { source: WGSL_SOURCE, entryPoint: "mainVertex" },
				fragment: { source: WGSL_SOURCE, entryPoint: "mainFragment" },
			}),
			resources: { zoomBlurUniforms: zoomUniforms },
		});
		this.zoomUniforms = zoomUniforms;
	}

	private get values(): ZoomBlurUniformValues {
		return this.zoomUniforms.uniforms as ZoomBlurUniformValues;
	}

	get strength(): number {
		return this.values.uStrength;
	}

	set strength(value: number) {
		this.values.uStrength = value;
	}

	/** Blur origin in filter (stage) px. */
	set center(value: { x: number; y: number }) {
		this.values.uCenter = { x: value.x, y: value.y };
	}

	/** The card's size in filter px for Cap's ray cap; zero (the default) leaves rays uncapped. */
	set cardSize(value: { width: number; height: number } | null) {
		this.values.uCardSize = { x: value?.width ?? 0, y: value?.height ?? 0 };
	}
}
