import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import { cursorSetAssets } from "./uploadedCursorAssets";

// Minimal DOM stand-ins: cursor rasterization only needs canvases, 2D contexts and images.
const imageLoads: string[] = [];
const toDataURL = vi.fn(() => "data:image/png;base64,");
let failingUrl: string | null = null;

class FakeContext {
	drawImage = vi.fn();
	clearRect() {}
	putImageData() {}
	beginPath() {}
	arc() {}
	fill() {}
	stroke() {}
	getImageData(_x: number, _y: number, width: number, height: number) {
		const data = new Uint8ClampedArray(width * height * 4);
		for (let y = Math.floor(height / 4); y < Math.floor((height * 3) / 4); y += 1) {
			for (let x = Math.floor(width / 4); x < Math.floor((width * 3) / 4); x += 1) {
				data[(y * width + x) * 4 + 3] = 255;
			}
		}
		return { data, width, height };
	}
}

class FakeCanvas {
	width = 300;
	height = 150;
	private context = new FakeContext();
	getContext() {
		return this.context;
	}
	toDataURL = toDataURL;
}

class FakeImage {
	naturalWidth = 64;
	naturalHeight = 64;
	onload: (() => void) | null = null;
	onerror: (() => void) | null = null;
	set src(url: string) {
		imageLoads.push(url);
		queueMicrotask(() => (url === failingUrl ? this.onerror?.() : this.onload?.()));
	}
}

async function loadRenderer() {
	vi.resetModules();
	// Imported together after the reset: the overlay reads the asset cache the preload fills.
	const [{ PixiCursorOverlay }, { preloadCursorAssets }] = await Promise.all([
		import("./cursorRenderer"),
		import("./cursorAssets"),
	]);
	return { PixiCursorOverlay, preloadCursorAssets };
}

const macosUrls = Object.values(cursorSetAssets.macos).map((asset) => asset.url);
const tahoeUrls = Object.values(cursorSetAssets.tahoe).map((asset) => asset.url);

describe("cursor asset loading", () => {
	beforeEach(() => {
		imageLoads.length = 0;
		toDataURL.mockClear();
		failingUrl = null;
		vi.stubGlobal("document", { createElement: () => new FakeCanvas() });
		vi.stubGlobal("Image", FakeImage);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("rasterizes only the requested style, without a PNG round trip", async () => {
		const { preloadCursorAssets } = await loadRenderer();

		await preloadCursorAssets("macos");

		expect(imageLoads).toHaveLength(macosUrls.length);
		expect(new Set(imageLoads)).toEqual(new Set(macosUrls));
		expect(toDataURL).not.toHaveBeenCalled();
	});

	it("loads each style once and derives the inverted set from Tahoe", async () => {
		const { preloadCursorAssets } = await loadRenderer();

		await Promise.all([preloadCursorAssets("tahoe-inverted"), preloadCursorAssets("tahoe")]);
		await preloadCursorAssets("tahoe-inverted");

		expect(imageLoads).toHaveLength(tahoeUrls.length);
		expect(new Set(imageLoads)).toEqual(new Set(tahoeUrls));
	});

	it("retries a style whose arrow failed to load", async () => {
		const { preloadCursorAssets } = await loadRenderer();
		vi.spyOn(console, "warn").mockImplementation(() => {});
		failingUrl = cursorSetAssets.macos.arrow?.url ?? null;

		await expect(preloadCursorAssets("macos")).rejects.toThrow(/macos arrow/);

		failingUrl = null;
		await expect(preloadCursorAssets("macos")).resolves.toBeUndefined();
	});

	it("hides the cursor sprite until the selected style is loaded", async () => {
		const { PixiCursorOverlay, preloadCursorAssets } = await loadRenderer();
		await preloadCursorAssets("tahoe");
		const overlay = new PixiCursorOverlay({ style: "tahoe" });
		const [, shadowSprite, cursorSprite] = overlay.container.children;
		const samples: CursorTelemetryPoint[] = [
			{ timeMs: 0, cx: 0.5, cy: 0.5, interactionType: "move", cursorType: "arrow" },
			{ timeMs: 100, cx: 0.5, cy: 0.5, interactionType: "move", cursorType: "text" },
		];
		const viewport = { x: 0, y: 0, width: 1920, height: 1080 };

		overlay.update(samples, 50, viewport, true, true);
		expect(cursorSprite.visible).toBe(true);
		expect(shadowSprite.visible).toBe(true);

		overlay.setStyle("figma");
		overlay.update(samples, 60, viewport, true, true);
		expect(cursorSprite.visible).toBe(false);
		expect(shadowSprite.visible).toBe(false);

		await preloadCursorAssets("figma");
		overlay.setStyle("figma");
		overlay.update(samples, 70, viewport, true, true);
		expect(cursorSprite.visible).toBe(true);
		// The minimal cursor carries its own shadow.
		expect(shadowSprite.visible).toBe(false);

		overlay.destroy();
	});

	it("shrinks the cursor before a press and fades it while idle only when enabled", async () => {
		const { PixiCursorOverlay, preloadCursorAssets } = await loadRenderer();
		await preloadCursorAssets("tahoe");
		const samples: CursorTelemetryPoint[] = [
			{ timeMs: 0, cx: 0.5, cy: 0.5, interactionType: "move", cursorType: "arrow" },
			{ timeMs: 1000, cx: 0.5, cy: 0.5, interactionType: "click", cursorType: "arrow" },
			{ timeMs: 1200, cx: 0.5, cy: 0.5, interactionType: "mouseup", cursorType: "arrow" },
			{ timeMs: 9000, cx: 0.6, cy: 0.5, interactionType: "move", cursorType: "arrow" },
		];
		const viewport = { x: 0, y: 0, width: 1920, height: 1080 };
		const render = (
			config: { pressShrink?: boolean; hideWhenIdle?: boolean },
			timeMs: number,
		) => {
			const overlay = new PixiCursorOverlay({
				style: "tahoe",
				clickBounce: 0,
				hideWhenIdleDelayMs: 1000,
				...config,
			});
			const [, shadowSprite, cursorSprite] = overlay.container.children;
			overlay.update(samples, timeMs, viewport, true, true);
			const result = {
				height: cursorSprite.height,
				alpha: cursorSprite.alpha,
				shadowAlpha: shadowSprite.alpha,
			};
			overlay.destroy();
			return result;
		};

		// Defaults render exactly as before: no shrink while held, no fade while resting.
		const restingDefault = render({}, 500);
		expect(render({}, 1100).height).toBeCloseTo(restingDefault.height);
		expect(render({}, 5000).alpha).toBeCloseTo(restingDefault.alpha);

		expect(render({ pressShrink: true }, 1000).height).toBeCloseTo(restingDefault.height * 0.8);
		expect(render({ pressShrink: true }, 500).height).toBeCloseTo(restingDefault.height);

		const idle = render({ hideWhenIdle: true }, 5000);
		expect(idle.alpha).toBe(0);
		expect(idle.shadowAlpha).toBe(0);
		expect(render({ hideWhenIdle: true }, 9000).alpha).toBeCloseTo(restingDefault.alpha);
	});

	it("holds the cursor sprite and its tilt still through the end freeze", async () => {
		const { PixiCursorOverlay, preloadCursorAssets } = await loadRenderer();
		const { freezeCursorTelemetryInRanges } = await import("./cursorVisibility");
		await preloadCursorAssets("tahoe");
		const moving: CursorTelemetryPoint[] = [];
		for (let timeMs = 0; timeMs <= 3000; timeMs += 33) {
			moving.push({ timeMs, cx: 0.1 + (0.3 * timeMs) / 1000, cy: 0.5, cursorType: "arrow" });
		}
		const samples = freezeCursorTelemetryInRanges(moving, [
			{ startMs: 1500, endMs: Number.POSITIVE_INFINITY },
		]);
		const viewport = { x: 0, y: 0, width: 1920, height: 1080 };
		const config = { style: "tahoe" as const, smoothingFactor: 0.67, sway: 1 };
		const pose = (overlay: InstanceType<typeof PixiCursorOverlay>) => {
			const [, , cursorSprite] = overlay.container.children;
			return { x: cursorSprite.position.x, rotation: cursorSprite.rotation };
		};

		// Export: every frame in order at 30 fps.
		const exported = new PixiCursorOverlay(config);
		let held: ReturnType<typeof pose> | null = null;
		for (let frame = 0; frame <= 90; frame += 1) {
			const timeMs = (frame * 1000) / 30;
			exported.update(samples, timeMs, viewport, true, false);
			if (timeMs < 1500) continue;
			held ??= pose(exported);
			expect(pose(exported)).toEqual(held);
		}
		expect(held?.rotation).not.toBe(0);
		// A cut inside the freeze (time jump) and a preview seek keep it where it stopped.
		exported.update(samples, 2900, viewport, true, false);
		exported.update(samples, 2100, viewport, true, true);
		expect(pose(exported)).toEqual(held);
		exported.destroy();

		// Preview: a seek straight into the freeze lands where playback stopped.
		const seeked = new PixiCursorOverlay(config);
		seeked.update(samples, 2200, viewport, true, true);
		expect(Math.abs(pose(seeked).x - (held?.x ?? 0))).toBeLessThan(1);
		seeked.destroy();
	});
});
