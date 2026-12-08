import { describe, expect, it, vi } from "vitest";
import { drawSquircleOnGraphics } from "@/lib/geometry/squircle";
import { normalizeProjectEditor } from "@/lib/project/projectPersistence";
import { SceneCompositor } from "@/lib/scene/compositor/SceneCompositor";
import {
	DEFAULT_DEVICE_FRAME,
	type DeviceFrameSettings,
	getDeviceFrameCardRect,
	getDeviceFrameShadowIntensity,
} from "@/lib/scene/frame/deviceFrame";
import type { DeviceFrameSceneShapes } from "@/lib/scene/frame/deviceFrameLayer";
import {
	computePaddedLayout,
	drawFrameBorder,
	getSceneFrameInsets,
	scalePreviewBorderRadius,
} from "@/lib/scene/frame/layoutUtils";
import { FrameRenderer } from "./frameRenderer";

type ShadowLayout = {
	maskX: number;
	maskY: number;
	maskWidth: number;
	maskHeight: number;
	maskRadius: number;
} | null;

function createGraphics() {
	return {
		visible: true,
		clear: vi.fn(),
		moveTo: vi.fn(),
		lineTo: vi.fn(),
		closePath: vi.fn(),
		fill: vi.fn(),
		cut: vi.fn(),
		rect: vi.fn(() => ({ fill: vi.fn() })),
	};
}

const config = {
	width: 1920,
	height: 1080,
	videoWidth: 2560,
	videoHeight: 1600,
};

/** The export's scene with mock graphics where the layout draws (the mask, border and chrome). */
function exportCompositor(
	settings: ReturnType<typeof frameSettings>,
	parts: { mask: unknown; border: unknown; chrome: unknown },
): SceneCompositor {
	const compositor = new SceneCompositor(settings as never, { zoomMotionBlur: false });
	return Object.assign(compositor, {
		sprite: { scale: { set: vi.fn() }, position: { set: vi.fn() } },
		maskGraphics: parts.mask,
		borderGraphics: parts.border,
		deviceFrameChrome: parts.chrome,
	});
}

/** The scene fields the layout reads, for one device frame. */
function frameSettings(
	deviceFrame: DeviceFrameSettings | undefined,
	overrides: Partial<{
		crop: unknown;
		padding: unknown;
		borderRadius: number;
		border: unknown;
	}> = {},
) {
	return {
		crop: overrides.crop ?? { x: 0, y: 0, width: 1, height: 1 },
		frame: {
			padding: overrides.padding ?? 20,
			borderRadius: overrides.borderRadius ?? 4,
			shadowIntensity: 0.67,
			border: overrides.border ?? { enabled: true, width: 2, color: "#FFFFFF", opacity: 1 },
			deviceFrame,
		},
	};
}

function layoutWith(Renderer: typeof FrameRenderer, deviceFrame: DeviceFrameSettings) {
	const updates: DeviceFrameSceneShapes[] = [];
	const shadowLayouts: ShadowLayout[] = [];
	const renderer = Object.create(Renderer.prototype) as Record<string, unknown> & {
		updateLayout: (scene: unknown) => void;
	};
	const settings = frameSettings(deviceFrame);
	const compositor = exportCompositor(settings, {
		mask: createGraphics(),
		border: createGraphics(),
		chrome: {
			update: (_frame: DeviceFrameSettings, shapes: DeviceFrameSceneShapes) => {
				updates.push(shapes);
				return Promise.resolve();
			},
		},
	});
	Object.assign(renderer, { config: { ...config, settings } });
	renderer.updateLayout({
		compositor,
		recording: { layOutShadow: (layout: ShadowLayout) => shadowLayouts.push(layout) },
	});
	return {
		shapes: updates[0],
		shadowLayouts,
		maskRect: compositor.maskRect,
	};
}

describe("export frame renderer with a device frame", () => {
	it("insets the video in the chrome card and hands the chrome its shapes", () => {
		const { shapes, maskRect } = layoutWith(FrameRenderer, {
			...DEFAULT_DEVICE_FRAME,
			style: "macOS",
		});
		expect(shapes).toBeDefined();
		expect(maskRect.x).toBeCloseTo(shapes.content.x, 9);
		expect(maskRect.y).toBeCloseTo(shapes.content.y, 9);
		expect(shapes.card).toMatchObject(getDeviceFrameCardRect("macOS", shapes.content));
		// The card is centered in the output.
		expect(shapes.card.x + shapes.card.width / 2).toBeCloseTo(960, 6);
		expect(shapes.card.y + shapes.card.height / 2).toBeCloseTo(540, 6);
	});

	it("keeps the old layout without a frame", () => {
		const { shapes } = layoutWith(FrameRenderer, DEFAULT_DEVICE_FRAME);
		expect(shapes.card).toEqual(shapes.content);
		expect(shapes.content.x + shapes.content.width / 2).toBeCloseTo(960, 6);
		expect(shapes.content.y + shapes.content.height / 2).toBeCloseTo(540, 6);
	});
});

describe("export frame renderer shadow with a device frame", () => {
	it("casts the shadow from the chrome card for bar styles", () => {
		const { shapes, shadowLayouts } = layoutWith(FrameRenderer, {
			...DEFAULT_DEVICE_FRAME,
			style: "browser",
		});
		expect(shadowLayouts).toEqual([
			{
				maskX: shapes.card.x,
				maskY: shapes.card.y,
				maskWidth: shapes.card.width,
				maskHeight: shapes.card.height,
				maskRadius: shapes.card.radius,
			},
		]);
	});

	it("casts no card shadow for the MacBook, which bakes its own", () => {
		const { shadowLayouts } = layoutWith(FrameRenderer, {
			...DEFAULT_DEVICE_FRAME,
			style: "macbook",
		});
		expect(shadowLayouts).toEqual([null]);
	});

	it("casts the shadow from the video without a frame, as before", () => {
		const { shapes, shadowLayouts } = layoutWith(FrameRenderer, DEFAULT_DEVICE_FRAME);
		expect(shadowLayouts[0]).toEqual({
			maskX: shapes.content.x,
			maskY: shapes.content.y,
			maskWidth: shapes.content.width,
			maskHeight: shapes.content.height,
			maskRadius: shapes.content.radius,
		});
	});
});

describe("old projects (saved before device frames)", () => {
	// A project editor as saved before B4: no `deviceFrame` field at all.
	const oldEditor = JSON.parse(
		JSON.stringify({
			borderRadius: 6,
			padding: { top: 20, bottom: 20, left: 20, right: 20, linked: true },
			cropRegion: { x: 0.05, y: 0, width: 0.9, height: 1 },
			shadowIntensity: 0.8,
			frameBorder: { enabled: true, width: 3, color: "#EF4444", opacity: 1 },
		}),
	);

	function recordedLayout(
		Renderer: typeof FrameRenderer,
		deviceFrame: DeviceFrameSettings | undefined,
	) {
		const editor = normalizeProjectEditor(oldEditor);
		const mask = createGraphics();
		const border = createGraphics();
		const shadowLayouts: ShadowLayout[] = [];
		const chromeUpdates: unknown[] = [];
		const renderer = Object.create(Renderer.prototype) as Record<string, unknown> & {
			updateLayout: (scene: unknown) => void;
		};
		const settings = frameSettings(deviceFrame, {
			crop: editor.cropRegion,
			padding: editor.padding,
			borderRadius: editor.borderRadius,
			border: editor.frameBorder,
		});
		const compositor = exportCompositor(settings, {
			mask,
			border,
			chrome: {
				update: (frame: DeviceFrameSettings | undefined) => {
					chromeUpdates.push(frame?.style);
					return Promise.resolve();
				},
			},
		});
		Object.assign(renderer, { config: { ...config, settings } });
		renderer.updateLayout({
			compositor,
			recording: { layOutShadow: (layout: ShadowLayout) => shadowLayouts.push(layout) },
		});
		return { editor, mask, border, shadowLayouts, chromeUpdates, compositor };
	}

	/** The mask, border and shadow exactly as the renderers drew them before B4. */
	function preB4Layout(editor: ReturnType<typeof normalizeProjectEditor>) {
		const layout = computePaddedLayout({
			width: config.width,
			height: config.height,
			padding: editor.padding,
			frameInsets: null,
			cropRegion: editor.cropRegion,
			videoWidth: config.videoWidth,
			videoHeight: config.videoHeight,
		});
		const maskShape = {
			x: layout.centerOffsetX,
			y: layout.centerOffsetY,
			width: layout.croppedDisplayWidth,
			height: layout.croppedDisplayHeight,
			radius: scalePreviewBorderRadius(
				layout.croppedDisplayWidth,
				layout.croppedDisplayHeight,
				editor.borderRadius,
			),
		};
		const mask = createGraphics();
		const border = createGraphics();
		mask.clear();
		drawSquircleOnGraphics(mask as never, maskShape);
		mask.fill({ color: 0xffffff });
		drawFrameBorder(border as never, maskShape, editor.frameBorder, config.width);
		return { layout, maskShape, mask, border };
	}

	const calls = (graphics: ReturnType<typeof createGraphics>) =>
		Object.fromEntries(
			Object.entries(graphics)
				.filter(([, value]) => typeof value === "function")
				.map(([key, fn]) => [key, (fn as ReturnType<typeof vi.fn>).mock.calls]),
		);

	it("normalize to no frame and draw exactly as before in the export frame renderer", () => {
		const normalized = normalizeProjectEditor(oldEditor);
		expect(normalized.deviceFrame).toEqual(DEFAULT_DEVICE_FRAME);
		const before = preB4Layout(normalized);
		expect(before.mask.moveTo.mock.calls.length).toBeGreaterThan(0);
		expect(before.border.visible).toBe(true);
		for (const deviceFrame of [normalized.deviceFrame, undefined]) {
			const after = recordedLayout(FrameRenderer, deviceFrame);
			expect(calls(after.mask)).toEqual(calls(before.mask));
			expect(calls(after.border)).toEqual(calls(before.border));
			expect(after.border.visible).toBe(before.border.visible);
			expect(after.chromeUpdates).toEqual([deviceFrame?.style]);
			expect(after.compositor.maskRect).toMatchObject({
				x: before.maskShape.x,
				y: before.maskShape.y,
				width: before.maskShape.width,
				height: before.maskShape.height,
			});
			expect(after.shadowLayouts).toEqual([
				{
					maskX: before.maskShape.x,
					maskY: before.maskShape.y,
					maskWidth: before.maskShape.width,
					maskHeight: before.maskShape.height,
					maskRadius: before.maskShape.radius,
				},
			]);
		}
	});

	it("keep the full shadow strength (only a MacBook frame replaces it)", () => {
		const normalized = normalizeProjectEditor(oldEditor);
		expect(getDeviceFrameShadowIntensity(0.8, normalized.deviceFrame)).toBe(0.8);
		expect(getDeviceFrameShadowIntensity(0.8, undefined)).toBe(0.8);
		expect(getSceneFrameInsets(normalized.deviceFrame, 2560, 1600, normalized.cropRegion)).toBe(
			null,
		);
	});
});
