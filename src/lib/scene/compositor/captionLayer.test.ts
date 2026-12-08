import { describe, expect, it } from "vitest";
import { buildActiveCaptionLayout } from "@/lib/scene/captions/captionLayout";
import {
	CAPTION_FONT_WEIGHT,
	CAPTION_LINE_HEIGHT,
	getCaptionPadding,
	getCaptionScaledFontSize,
	getCaptionScaledStrokeWidth,
	getCaptionTextMaxWidth,
} from "@/lib/scene/captions/captionStyle";
import {
	type AutoCaptionSettings,
	type CaptionCue,
	DEFAULT_AUTO_CAPTION_SETTINGS,
	getDefaultCaptionFontFamily,
	hasVisibleCaptions,
} from "@/lib/scene/model/captions";
import { getCaptionBoxRect, getCaptionTextMetrics, layoutCaptionAt } from "./captionLayer";

/** A measuring context whose text width depends on the font size it was given. */
function createMeasureContext() {
	return {
		font: "",
		measureText(text: string) {
			const size = Number(/ (\d+(?:\.\d+)?)px /.exec(this.font)?.[1] ?? 10);
			return { width: text.length * size * 0.55 };
		},
	};
}

const WORDS = "the quick brown fox jumps over the lazy dog and keeps running far away".split(" ");
const CUES: CaptionCue[] = [0, 1, 2].map((cueIndex) => ({
	id: `cue-${cueIndex}`,
	startMs: cueIndex * 4_000,
	endMs: cueIndex * 4_000 + 3_500,
	text: WORDS.join(" "),
	words: WORDS.map((text, index) => ({
		text,
		startMs: cueIndex * 4_000 + index * 250,
		endMs: cueIndex * 4_000 + index * 250 + 240,
		leadingSpace: index > 0,
	})),
}));

const SETTINGS: AutoCaptionSettings[] = [
	{ ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: true },
	{
		...DEFAULT_AUTO_CAPTION_SETTINGS,
		enabled: true,
		fontSize: 48,
		fontWeight: 800,
		strokeWidth: 3,
		maxWidth: 40,
	},
	{
		...DEFAULT_AUTO_CAPTION_SETTINGS,
		enabled: true,
		fontFamily: "Georgia",
		fontWeight: 600,
		uppercase: true,
		maxWidth: 90,
	},
];

describe("caption layer", () => {
	it("sizes and wraps captions consistently across settings and viewport widths", () => {
		let shownLayouts = 0;
		for (const settings of SETTINGS) {
			for (const viewportWidth of [960, 1280.5, 2560]) {
				const fontFamily = settings.fontFamily || getDefaultCaptionFontFamily();
				const fontSize = getCaptionScaledFontSize(
					settings.fontSize,
					viewportWidth,
					settings.maxWidth,
				);
				const maxTextWidthPx = getCaptionTextMaxWidth(
					viewportWidth,
					settings.maxWidth,
					fontSize,
				);
				const fontWeight = settings.fontWeight ?? CAPTION_FONT_WEIGHT;
				const metrics = getCaptionTextMetrics(settings, viewportWidth);
				expect(metrics).toEqual({
					fontFamily,
					fontSize,
					fontWeight,
					strokeWidthPx: getCaptionScaledStrokeWidth(settings.strokeWidth, fontSize),
					maxTextWidthPx,
					padding: getCaptionPadding(fontSize),
					font: `${fontWeight} ${fontSize}px ${fontFamily}`,
				});

				for (let timeMs = -500; timeMs < 12_500; timeMs += 137) {
					const legacyContext = createMeasureContext();
					legacyContext.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
					const legacyLayout = buildActiveCaptionLayout({
						cues: CUES,
						timeMs,
						settings,
						maxWidthPx: maxTextWidthPx,
						measureText: (text) => legacyContext.measureText(text).width,
					});

					const context = createMeasureContext();
					const layout = layoutCaptionAt(
						CUES,
						settings,
						timeMs,
						metrics,
						context as unknown as CanvasRenderingContext2D,
					);
					expect(context.font).toBe(legacyContext.font);
					expect(layout).toEqual(legacyLayout);
					if (layout) shownLayouts += 1;
				}
			}
		}
		expect(shownLayouts).toBeGreaterThan(100);
	});

	it("returns null without measuring when captions are disabled", () => {
		const disabled = { ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: false };
		const metrics = getCaptionTextMetrics(disabled, 1280);
		const context = createMeasureContext();
		const layout = layoutCaptionAt(
			CUES,
			disabled,
			1_000,
			metrics,
			context as unknown as CanvasRenderingContext2D,
		);

		expect(layout).toBeNull();
		expect(context.font).toBe("");
	});

	it("computes the caption box rectangle centered horizontally above bottomOffset", () => {
		const settings: AutoCaptionSettings = {
			...DEFAULT_AUTO_CAPTION_SETTINGS,
			enabled: true,
			maxWidth: 50,
			bottomOffset: 8,
		};
		const width = 1920;
		const height = 1080;
		const metrics = getCaptionTextMetrics(settings, width);
		const context = createMeasureContext();
		const layout = layoutCaptionAt(
			CUES,
			settings,
			1_000,
			metrics,
			context as unknown as CanvasRenderingContext2D,
		);
		expect(layout).not.toBeNull();
		if (!layout) return;

		const rect = getCaptionBoxRect(layout, settings, metrics, width, height);
		const expectedLineHeight = metrics.fontSize * CAPTION_LINE_HEIGHT;
		const expectedHeight =
			layout.visibleLines.length * expectedLineHeight + metrics.padding.y * 2;
		const widest = Math.max(...layout.visibleLines.map((line) => line.width));
		const expectedWidth = Math.min(
			width * (settings.maxWidth / 100) + metrics.padding.x * 2,
			widest + metrics.padding.x * 2,
		);
		const expectedBottom = height - (height * settings.bottomOffset) / 100;

		expect(rect.lineHeight).toBeCloseTo(expectedLineHeight);
		expect(rect.width).toBeCloseTo(expectedWidth);
		expect(rect.height).toBeCloseTo(expectedHeight);
		expect(rect.centerX).toBeCloseTo(width / 2);
		expect(rect.centerY).toBeCloseTo(expectedBottom - expectedHeight / 2);
		expect(rect.x).toBeCloseTo(rect.centerX - rect.width / 2);
		expect(rect.y).toBeCloseTo(expectedBottom - expectedHeight);
	});

	it("places getCaptionBoxRect accurately for bottom, middle and top positions", () => {
		const viewportWidth = 1920;
		const viewportHeight = 1080;
		const cue: CaptionCue[] = [{ id: "c1", startMs: 0, endMs: 2_000, text: "Hello Framelo" }];
		const ctx = createMeasureContext() as unknown as CanvasRenderingContext2D;

		const bottomSettings: AutoCaptionSettings = {
			...DEFAULT_AUTO_CAPTION_SETTINGS,
			enabled: true,
			verticalPosition: "bottom",
			bottomOffset: 10,
		};
		const bottomMetrics = getCaptionTextMetrics(bottomSettings, viewportWidth);
		const bottomLayout = layoutCaptionAt(cue, bottomSettings, 500, bottomMetrics, ctx)!;
		const bottomRect = getCaptionBoxRect(
			bottomLayout,
			bottomSettings,
			bottomMetrics,
			viewportWidth,
			viewportHeight,
		);
		expect(bottomRect.y + bottomRect.height).toBeCloseTo(viewportHeight * 0.9);
		expect(bottomRect.centerX).toBeCloseTo(viewportWidth / 2);

		const topSettings: AutoCaptionSettings = { ...bottomSettings, verticalPosition: "top" };
		const topRect = getCaptionBoxRect(
			bottomLayout,
			topSettings,
			bottomMetrics,
			viewportWidth,
			viewportHeight,
		);
		expect(topRect.y).toBeCloseTo(viewportHeight * 0.1);
		expect(topRect.centerY).toBeCloseTo(viewportHeight * 0.1 + topRect.height / 2);

		const middleSettings: AutoCaptionSettings = {
			...bottomSettings,
			verticalPosition: "middle",
			bottomOffset: 25,
		};
		const middleRect = getCaptionBoxRect(
			bottomLayout,
			middleSettings,
			bottomMetrics,
			viewportWidth,
			viewportHeight,
		);
		expect(middleRect.centerY).toBeCloseTo(viewportHeight / 2);
		expect(middleRect.y).toBeCloseTo(viewportHeight / 2 - middleRect.height / 2);
	});
});

describe("hasVisibleCaptions", () => {
	it("returns true only when settings are enabled and at least one cue exists", () => {
		const enabled = { ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: true };
		const disabled = { ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: false };

		expect(hasVisibleCaptions(enabled, CUES)).toBe(true);
		expect(hasVisibleCaptions(disabled, CUES)).toBe(false);
		expect(hasVisibleCaptions(enabled, [])).toBe(false);
		expect(hasVisibleCaptions(undefined, CUES)).toBe(false);
		expect(hasVisibleCaptions(null, CUES)).toBe(false);
		expect(hasVisibleCaptions(enabled, undefined)).toBe(false);
		expect(hasVisibleCaptions(enabled, null)).toBe(false);
	});
});
