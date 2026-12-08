import { afterEach, describe, expect, it, vi } from "vitest";
import { rasterizeShadowLayer, type ShadowLayer } from "./shadowLayers";

vi.mock("pixi.js", () => {
	const texture = { source: { update: vi.fn() } };
	return {
		Container: class {},
		Sprite: class {},
		Texture: { from: vi.fn(() => texture) },
	};
});

type RasterizeOptions = Parameters<typeof rasterizeShadowLayer>[1];

function createShadowLayer() {
	const fills: Array<{ fillStyle: string; composite: string; rule?: string }> = [];
	const context = {
		filter: "none",
		fillStyle: "",
		globalCompositeOperation: "source-over",
		clearRect: vi.fn(),
		save: vi.fn(),
		restore: vi.fn(),
		beginPath: vi.fn(),
		moveTo: vi.fn(),
		lineTo: vi.fn(),
		closePath: vi.fn(),
		fill: vi.fn((rule?: string) => {
			fills.push({
				fillStyle: context.fillStyle,
				composite: context.globalCompositeOperation,
				rule,
			});
		}),
	};
	const layer = {
		container: { visible: false, alpha: 0 },
		sprite: { position: { set: vi.fn() }, texture: { destroy: vi.fn() } },
		canvas: { width: 0, height: 0 },
		context,
		textureSource: { update: vi.fn() },
		offsetScale: 12,
		alphaScale: 0.7,
		blurScale: 48,
	};
	// The layer's canvas is replaced at the size the shadow needs, drawing to `context`.
	vi.stubGlobal("document", {
		createElement: () => ({ width: 0, height: 0, getContext: () => context }),
	});
	return { layer, fills };
}

function rasterize(options: RasterizeOptions) {
	const { layer, fills } = createShadowLayer();
	rasterizeShadowLayer(layer as unknown as ShadowLayer, options);
	return { layer, fills };
}

afterEach(() => {
	vi.unstubAllGlobals();
});

const base: RasterizeOptions = {
	x: 100,
	y: 60,
	width: 800,
	height: 450,
	radius: 36,
	offsetY: 24,
	alpha: 0.47,
	blur: 96,
};

describe("FrameRenderer frame shadow", () => {
	it("casts only the content shape when there is no border", () => {
		const { layer, fills } = rasterize(base);

		expect(fills).toEqual([
			{ fillStyle: "rgba(0, 0, 0, 0.47)", composite: "source-over", rule: undefined },
		]);
		// Same padding as before borders existed: blur * 2 + offset.
		expect(layer.canvas).toMatchObject({ width: 800 + 216 * 2, height: 450 + 216 * 2 });
		expect(layer.sprite.position.set).toHaveBeenCalledWith(100 - 216, 60 - 216);
	});

	it("adds the border ring at its own opacity, the way the preview drop-shadow sees it", () => {
		const { layer, fills } = rasterize({ ...base, border: { width: 6, opacity: 0.5 } });

		expect(fills).toEqual([
			{ fillStyle: "rgba(0, 0, 0, 0.47)", composite: "source-over", rule: undefined },
			{ fillStyle: "rgba(0, 0, 0, 0.235)", composite: "lighter", rule: "evenodd" },
		]);
		expect(layer.canvas).toMatchObject({ width: 800 + 222 * 2, height: 450 + 222 * 2 });
		expect(layer.sprite.position.set).toHaveBeenCalledWith(100 - 222, 60 - 222);
	});
});
