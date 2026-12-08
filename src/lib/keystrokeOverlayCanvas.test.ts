import { describe, expect, it } from "vitest";
import {
	type AutoCaptionSettings,
	DEFAULT_AUTO_CAPTION_SETTINGS,
} from "@/lib/scene/model/captions";
import { DEFAULT_KEYSTROKE_OVERLAY, type KeystrokeOverlayData } from "./keystrokeOverlay";
import { measureCaptionBoxRect, renderKeystrokeOverlay } from "./keystrokeOverlayCanvas";

/** A 2D context that records what is drawn; text is 8 px per character. */
function createRecordingContext() {
	const calls: Array<{ op: string; args: unknown[]; alpha: number; fill: string }> = [];
	const ctx = {
		font: "",
		fillStyle: "",
		globalAlpha: 1,
		textAlign: "start",
		textBaseline: "alphabetic",
		save() {},
		restore() {},
		beginPath() {},
		measureText: (text: string) => ({ width: Array.from(text).length * 8 }),
		roundRect(...args: unknown[]) {
			calls.push({ op: "roundRect", args, alpha: ctx.globalAlpha, fill: ctx.fillStyle });
		},
		fill() {
			calls.push({ op: "fill", args: [], alpha: ctx.globalAlpha, fill: ctx.fillStyle });
		},
		fillText(...args: unknown[]) {
			calls.push({ op: "fillText", args, alpha: ctx.globalAlpha, fill: ctx.fillStyle });
		},
	};
	return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const data: KeystrokeOverlayData = {
	settings: { ...DEFAULT_KEYSTROKE_OVERLAY, enabled: true },
	segments: [
		{
			startMs: 1000,
			endMs: 2000,
			text: "hey",
			keys: [
				{ code: "KeyH", offsetMs: 0 },
				{ code: "KeyE", offsetMs: 100 },
				{ code: "KeyY", offsetMs: 200 },
			],
		},
	],
};

describe("renderKeystrokeOverlay", () => {
	it("draws the box and the typed text with the fade", () => {
		const { ctx, calls } = createRecordingContext();
		const overlay = renderKeystrokeOverlay(ctx, data, 1920, 1080, 1150, 1150);
		expect(overlay?.layout.lines).toEqual(["he"]);
		const box = calls.find((call) => call.op === "roundRect");
		const text = calls.find((call) => call.op === "fillText");
		expect(box?.fill).toBe("rgba(0, 0, 0, 0.95)");
		expect(box?.alpha).toBe(1);
		expect(text?.args[0]).toBe("he");
		expect(text?.fill).toBe("#FFFFFF");
		expect(box?.args.slice(0, 2)).toEqual([overlay?.layout.box.x, overlay?.layout.box.y]);
	});

	it("draws the fade-in at partial opacity", () => {
		const { ctx, calls } = createRecordingContext();
		renderKeystrokeOverlay(ctx, data, 1920, 1080, 1075, 1075);
		expect(calls.find((call) => call.op === "fill")?.alpha).toBeCloseTo(0.5);
	});

	it("draws nothing when off, outside a group or without data", () => {
		for (const [overlay, time] of [
			[{ ...data, settings: DEFAULT_KEYSTROKE_OVERLAY }, 1500],
			[data, 500],
			[data, 3000],
			[null, 1500],
		] as const) {
			const { ctx, calls } = createRecordingContext();
			expect(renderKeystrokeOverlay(ctx, overlay, 1920, 1080, time, time)).toBeNull();
			expect(calls).toEqual([]);
		}
	});

	it("keeps clear of the caption shown at the source time", () => {
		const captions = {
			cues: [{ id: "c1", startMs: 0, endMs: 10_000, text: "hello there" }],
			settings: { ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: true } as AutoCaptionSettings,
		};
		const { ctx } = createRecordingContext();
		const caption = measureCaptionBoxRect(ctx, captions, 1920, 1080, 5000);
		expect(caption).not.toBeNull();
		if (!caption) return;
		expect(caption.y + caption.height).toBeCloseTo(
			1080 - (1080 * captions.settings.bottomOffset) / 100,
		);
		expect(caption.x + caption.width / 2).toBeCloseTo(960);

		const overlay = renderKeystrokeOverlay(ctx, data, 1920, 1080, 1500, 5000, captions);
		const box = overlay?.layout.box;
		expect(box && box.y + box.height).toBeLessThanOrEqual(caption.y - 15 + 1e-6);
		// No caption at this source time: the box stays at its normal place.
		const without = renderKeystrokeOverlay(ctx, data, 1920, 1080, 1500, 20_000, captions);
		expect(without?.layout.box.y).toBeGreaterThan(box?.y ?? 0);
	});

	it("tracks top and middle caption positions so collision avoidance matches caption placement", () => {
		const { ctx } = createRecordingContext();
		const topCaptions = {
			cues: [{ id: "c1", startMs: 0, endMs: 10_000, text: "hello there" }],
			settings: {
				...DEFAULT_AUTO_CAPTION_SETTINGS,
				enabled: true,
				verticalPosition: "top" as const,
				bottomOffset: 6,
			},
		};
		const topRect = measureCaptionBoxRect(ctx, topCaptions, 1920, 1080, 5000);
		expect(topRect).not.toBeNull();
		expect(topRect?.y).toBeCloseTo(1080 * 0.06);

		// Bottom-center keystroke overlay does not move when captions sit at the top.
		const withTop = renderKeystrokeOverlay(ctx, data, 1920, 1080, 1500, 5000, topCaptions);
		const withoutCaptions = renderKeystrokeOverlay(ctx, data, 1920, 1080, 1500, 5000, null);
		expect(withTop?.layout.box.y).toBeCloseTo(withoutCaptions?.layout.box.y ?? 0);

		const middleCaptions = {
			...topCaptions,
			settings: { ...topCaptions.settings, verticalPosition: "middle" as const },
		};
		const middleRect = measureCaptionBoxRect(ctx, middleCaptions, 1920, 1080, 5000);
		expect(middleRect).not.toBeNull();
		if (middleRect) {
			expect(middleRect.y + middleRect.height / 2).toBeCloseTo(540);
		}
	});
});
