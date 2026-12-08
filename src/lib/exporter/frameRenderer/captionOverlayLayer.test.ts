import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyCaptionStylePreset } from "@/lib/scene/captions/captionStyle";
import {
	type AutoCaptionSettings,
	type CaptionCue,
	DEFAULT_AUTO_CAPTION_SETTINGS,
} from "@/lib/scene/model/captions";

const { textureFromMock } = vi.hoisted(() => ({
	textureFromMock: vi.fn(() => ({ source: { update: vi.fn() }, destroy: vi.fn() })),
}));

vi.mock("pixi.js", () => {
	class MockContainer {
		visible = true;
		addChild = vi.fn();
	}
	class MockSprite {
		visible = true;
		alpha = 1;
		x = 0;
		y = 0;
		scale = {
			x: 1,
			y: 1,
			set: vi.fn((value: number) => {
				this.scale.x = value;
				this.scale.y = value;
			}),
		};
		anchor = {
			x: 0.5,
			y: 0.5,
			set: vi.fn((value: number) => {
				this.anchor.x = value;
				this.anchor.y = value;
			}),
		};
		position = {
			set: vi.fn((x: number, y: number) => {
				this.x = x;
				this.y = y;
			}),
		};
		texture: unknown;
		constructor(texture: unknown) {
			this.texture = texture;
		}
	}
	return {
		Container: MockContainer,
		Sprite: MockSprite,
		Texture: { from: textureFromMock },
	};
});

import { CaptionOverlayLayer } from "./captionOverlayLayer";

interface DrawCall {
	op: string;
	args: unknown[];
	fillStyle: string;
	strokeStyle: string;
	lineWidth: number;
	lineJoin: string;
	shadowColor: string;
	shadowBlur: number;
	globalAlpha: number;
	font: string;
}

function createRecordingCanvas() {
	const calls: DrawCall[] = [];
	const record =
		(op: string) =>
		(...args: unknown[]) => {
			calls.push({
				op,
				args,
				fillStyle: ctx.fillStyle,
				strokeStyle: ctx.strokeStyle,
				lineWidth: ctx.lineWidth,
				lineJoin: ctx.lineJoin,
				shadowColor: ctx.shadowColor,
				shadowBlur: ctx.shadowBlur,
				globalAlpha: ctx.globalAlpha,
				font: ctx.font,
			});
		};
	const ctx = {
		font: "",
		fillStyle: "",
		strokeStyle: "",
		lineWidth: 1,
		lineJoin: "miter",
		miterLimit: 10,
		shadowColor: "transparent",
		shadowBlur: 0,
		shadowOffsetX: 0,
		shadowOffsetY: 0,
		globalAlpha: 1,
		textAlign: "start",
		textBaseline: "alphabetic",
		imageSmoothingEnabled: true,
		imageSmoothingQuality: "high",
		save: record("save"),
		restore: record("restore"),
		clearRect: record("clearRect"),
		beginPath: record("beginPath"),
		moveTo: vi.fn(),
		lineTo: vi.fn(),
		bezierCurveTo: vi.fn(),
		closePath: vi.fn(),
		drawImage: vi.fn(),
		roundRect: record("roundRect"),
		fill: record("fill"),
		translate: record("translate"),
		scale: record("scale"),
		strokeText: record("strokeText"),
		fillText: record("fillText"),
		measureText: (text: string) => ({ width: text.length * 14 }),
	};
	return {
		width: 0,
		height: 0,
		getContext: vi.fn(() => ctx),
		ctx,
		calls,
	};
}

const CUES: CaptionCue[] = [
	{
		id: "cue-1",
		startMs: 0,
		endMs: 2_000,
		text: "Hello Framelo world",
		words: [
			{ text: "Hello", startMs: 0, endMs: 600 },
			{ text: "Framelo", startMs: 600, endMs: 1_300, leadingSpace: true },
			{ text: "world", startMs: 1_300, endMs: 2_000, leadingSpace: true },
		],
	},
];

let createdCanvases: ReturnType<typeof createRecordingCanvas>[] = [];

beforeEach(() => {
	createdCanvases = [];
	textureFromMock.mockClear();
	vi.stubGlobal("document", {
		createElement: vi.fn(() => {
			const canvas = createRecordingCanvas();
			createdCanvases.push(canvas);
			return canvas;
		}),
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

function renderAt(settings: AutoCaptionSettings, timeMs: number) {
	const layer = new CaptionOverlayLayer(CUES, settings, 1920, 1080);
	layer.setup();
	layer.update(timeMs);
	const rasterCanvas = createdCanvases.at(-1)!;
	return { layer, calls: rasterCanvas.calls };
}

describe("CaptionOverlayLayer", () => {
	it("stays hidden and draws nothing when captions are disabled, even with populated cues", () => {
		const layer = new CaptionOverlayLayer(
			CUES,
			{ ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: false },
			1920,
			1080,
		);
		expect(layer.container.visible).toBe(false);

		layer.setup();
		layer.update(900);

		const compositeCtx = createRecordingCanvas().ctx as unknown as CanvasRenderingContext2D;
		layer.drawTo(compositeCtx);

		expect(layer.container.visible).toBe(false);
		expect(createdCanvases).toHaveLength(0);
		expect(textureFromMock).not.toHaveBeenCalled();
		expect(layer.container.addChild).not.toHaveBeenCalled();
		expect(compositeCtx.drawImage).not.toHaveBeenCalled();
	});

	it("rasterizes and draws active captions when enabled, and hides between cues", () => {
		const layer = new CaptionOverlayLayer(
			CUES,
			{ ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: true },
			1920,
			1080,
		);

		layer.setup();
		layer.update(900);

		expect(layer.container.visible).toBe(true);
		expect(textureFromMock).toHaveBeenCalledTimes(1);
		expect(layer.container.addChild).toHaveBeenCalledTimes(1);

		const rasterCanvas = createdCanvases.at(-1);
		expect(rasterCanvas?.calls.some((call) => call.op === "fillText")).toBe(true);

		const compositeCtx = createRecordingCanvas().ctx as unknown as CanvasRenderingContext2D;
		layer.drawTo(compositeCtx);
		expect(compositeCtx.drawImage).toHaveBeenCalledTimes(1);

		layer.update(4_000);
		expect(layer.container.visible).toBe(false);

		const idleCompositeCtx = createRecordingCanvas().ctx as unknown as CanvasRenderingContext2D;
		layer.drawTo(idleCompositeCtx);
		expect(idleCompositeCtx.drawImage).not.toHaveBeenCalled();
	});

	it("draws Bold Social with uppercase, stroke before fill, drop shadow, no box, and active scale", () => {
		const settings = applyCaptionStylePreset(
			{ ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: true, animationStyle: "none" },
			"boldSocial",
		);
		const { calls } = renderAt(settings, 900);

		// Transparent box: no background squircle fill.
		expect(calls.filter((call) => call.op === "fill")).toHaveLength(0);

		const strokeCalls = calls.filter((call) => call.op === "strokeText");
		const fillTextCalls = calls.filter((call) => call.op === "fillText");
		expect(strokeCalls.map((call) => call.args[0])).toEqual(["HELLO", "FRAMELO", "WORLD"]);
		expect(fillTextCalls.map((call) => call.args[0])).toEqual(["HELLO", "FRAMELO", "WORLD"]);

		// Every word strokes before filling with round join and shadow on stroke only.
		const firstStrokeIdx = calls.findIndex((call) => call.op === "strokeText");
		const firstFillIdx = calls.findIndex((call) => call.op === "fillText");
		expect(firstStrokeIdx).toBeLessThan(firstFillIdx);
		expect(strokeCalls[0].lineJoin).toBe("round");
		expect(strokeCalls[0].strokeStyle).toBe("#000000");
		expect(strokeCalls[0].shadowBlur).toBeGreaterThan(0);
		expect(fillTextCalls[0].shadowColor).toBe("transparent");
		expect(fillTextCalls[0].font).toContain("800 ");

		// Active word ("FRAMELO") uses activeTextColor and scales up.
		expect(fillTextCalls[1].fillStyle).toBe("#FFE066");
		expect(calls.some((call) => call.op === "scale" && call.args[0] === 1.08)).toBe(true);
	});

	it("draws Karaoke with custom dark box color and rounded pill behind the active word", () => {
		const settings = applyCaptionStylePreset(
			{ ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: true },
			"karaoke",
		);
		const { calls } = renderAt(settings, 900);

		const fills = calls.filter((call) => call.op === "fill");
		expect(fills[0].fillStyle).toBe("rgba(9, 9, 11, 0.78)");

		const pillRect = calls.find((call) => call.op === "roundRect");
		expect(pillRect).toBeDefined();
		expect(pillRect?.fillStyle).toBe("#6366F1");

		// Pill is painted before text so adjacent letters stay above the pill edge.
		const pillIdx = calls.findIndex((call) => call.op === "roundRect");
		const firstTextIdx = calls.findIndex((call) => call.op === "fillText");
		expect(pillIdx).toBeLessThan(firstTextIdx);
	});

	it("places the sprite at top, middle and bottom positions", () => {
		const spritePosition = (verticalPosition: AutoCaptionSettings["verticalPosition"]) => {
			const settings: AutoCaptionSettings = {
				...DEFAULT_AUTO_CAPTION_SETTINGS,
				enabled: true,
				animationStyle: "none",
				verticalPosition,
				bottomOffset: 8,
			};
			const layer = new CaptionOverlayLayer(CUES, settings, 1920, 1080);
			layer.setup();
			layer.update(900);
			const sprite = (layer as unknown as { sprite: { x: number; y: number } }).sprite;
			return { x: sprite.x, y: sprite.y };
		};

		const top = spritePosition("top");
		const middle = spritePosition("middle");
		const bottom = spritePosition("bottom");

		expect(top.y).toBeLessThan(300);
		expect(middle.y).toBeCloseTo(540);
		expect(bottom.y).toBeGreaterThan(800);
	});
});
