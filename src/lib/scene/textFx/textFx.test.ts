import { describe, expect, it } from "vitest";
import {
	type AnnotationRegion,
	DEFAULT_ANNOTATION_POSITION,
	DEFAULT_ANNOTATION_SIZE,
	DEFAULT_ANNOTATION_STYLE,
} from "@/lib/scene/model/annotations";
import {
	applyTextPreset,
	DEFAULT_TEXT_FX,
	isNeutralTextFx,
	normalizeAnnotationTextFx,
	patchTextFx,
	resolveTextFontWeight,
	TEXT_PRESETS,
	usesTextFx,
} from "./textFx";
import { applyTextPresetToRegion, patchRegionTextFx } from "./textFxCommands";
import { matchTextPreset } from "./textPresetMatch";

function textRegion(overrides: Partial<AnnotationRegion> = {}): AnnotationRegion {
	return {
		id: "annotation-1",
		startMs: 0,
		endMs: 3000,
		type: "text",
		content: "Hello",
		position: { ...DEFAULT_ANNOTATION_POSITION },
		size: { ...DEFAULT_ANNOTATION_SIZE },
		style: { ...DEFAULT_ANNOTATION_STYLE },
		zIndex: 1,
		...overrides,
	};
}

describe("normalizeAnnotationTextFx", () => {
	it("drops missing, malformed and neutral fx", () => {
		expect(normalizeAnnotationTextFx(undefined)).toBeUndefined();
		expect(normalizeAnnotationTextFx(null)).toBeUndefined();
		expect(normalizeAnnotationTextFx("fade")).toBeUndefined();
		expect(normalizeAnnotationTextFx({})).toBeUndefined();
		expect(normalizeAnnotationTextFx({ ...DEFAULT_TEXT_FX })).toBeUndefined();
		expect(normalizeAnnotationTextFx({ animationIn: "spin" })).toBeUndefined();
	});

	it("fills defaults around the fields it gets", () => {
		expect(normalizeAnnotationTextFx({ animationIn: "fade" })).toEqual({
			...DEFAULT_TEXT_FX,
			animationIn: "fade",
		});
	});

	it("clamps out-of-range numbers and rejects bad types", () => {
		const fx = normalizeAnnotationTextFx({
			animationIn: "pop",
			animationOut: 3,
			animationInDuration: 99,
			animationOutDuration: -1,
			letterSpacing: 9999,
			lineHeight: 0.1,
			fontWeight: 1234.4,
			shadow: 2,
			glow: Number.NaN,
			strokeWidth: 100,
			strokeColor: "",
			gradientColor: 7,
			backgroundShape: "highlight",
			uppercase: "yes",
		});
		expect(fx).toEqual({
			...DEFAULT_TEXT_FX,
			animationIn: "pop",
			animationInDuration: 5,
			animationOutDuration: 0,
			letterSpacing: 240,
			lineHeight: 0.5,
			fontWeight: 900,
			shadow: 1,
			strokeWidth: 40,
		});
	});

	it("is idempotent", () => {
		const once = normalizeAnnotationTextFx({
			animationIn: "words",
			glow: 0.4,
			fontWeight: 800,
		});
		expect(normalizeAnnotationTextFx(once)).toEqual(once);
	});
});

describe("patching", () => {
	it("returns to no fx once everything is back to default", () => {
		const fx = patchTextFx(undefined, { animationOut: "fade" });
		expect(fx?.animationOut).toBe("fade");
		expect(patchTextFx(fx, { animationOut: "none" })).toBeUndefined();
	});

	it("removes the textFx key from the region when neutral", () => {
		const animated = patchRegionTextFx(textRegion(), { animationIn: "zoom" });
		expect(usesTextFx(animated)).toBe(true);
		const plain = patchRegionTextFx(animated, { animationIn: "none" });
		expect("textFx" in plain).toBe(false);
		expect(plain).toEqual(textRegion());
	});

	it("only text annotations use the fx renderer", () => {
		const fx = normalizeAnnotationTextFx({ animationIn: "fade" });
		expect(usesTextFx(textRegion({ textFx: fx }))).toBe(true);
		expect(usesTextFx(textRegion({ type: "image", textFx: fx }))).toBe(false);
		expect(usesTextFx(textRegion())).toBe(false);
	});

	it("resolves the weight from the bold toggle unless overridden", () => {
		expect(resolveTextFontWeight({ fontWeight: "bold" }, DEFAULT_TEXT_FX)).toBe(700);
		expect(resolveTextFontWeight({ fontWeight: "normal" }, DEFAULT_TEXT_FX)).toBe(400);
		expect(
			resolveTextFontWeight({ fontWeight: "bold" }, { ...DEFAULT_TEXT_FX, fontWeight: 900 }),
		).toBe(900);
	});
});

describe("title presets", () => {
	it("ports Cap's 16 presets with unique ids and non-neutral fx", () => {
		expect(TEXT_PRESETS).toHaveLength(16);
		expect(new Set(TEXT_PRESETS.map((preset) => preset.id)).size).toBe(16);
		for (const preset of TEXT_PRESETS) {
			const applied = applyTextPreset(textRegion(), preset);
			expect(applied.textFx).toBeDefined();
			expect(isNeutralTextFx(applied.textFx!)).toBe(false);
		}
	});

	it("keeps Cap's numbers", () => {
		const byId = Object.fromEntries(TEXT_PRESETS.map((preset) => [preset.id, preset.style]));
		expect(byId.title).toMatchObject({
			fontSize: 96,
			fontWeight: 700,
			letterSpacing: -1,
			lineHeight: 1.1,
			shadow: 0.35,
			animationIn: "slideUp",
			animationInDuration: 0.35,
			animationOut: "fade",
			animationOutDuration: 0.25,
		});
		expect(byId.cinematic).toMatchObject({
			uppercase: true,
			letterSpacing: 12,
			animationIn: "tracking",
			animationInDuration: 0.9,
			animationOut: "tracking",
			animationOutDuration: 0.6,
		});
		expect(byId.sticker).toMatchObject({
			strokeWidth: 8,
			fontWeight: 900,
			animationOut: "pop",
		});
		expect(byId.highlight).toMatchObject({ backgroundColor: "#ffe14d", animationIn: "wipe" });
		expect(byId.neon).toMatchObject({ glow: 1, color: "#7df9ff" });
	});

	it("scales the box with the font, top edge and horizontal centre fixed", () => {
		const region = textRegion({
			position: { x: 10, y: 20 },
			size: { width: 30, height: 20 },
			style: { ...DEFAULT_ANNOTATION_STYLE, fontSize: 32 },
		});
		const title = TEXT_PRESETS.find((preset) => preset.id === "kicker")!; // 26 px
		const applied = applyTextPreset(region, title);
		const scale = 26 / 32;
		expect(applied.size.width).toBeCloseTo(30 * scale, 9);
		expect(applied.size.height).toBeCloseTo(20 * scale, 9);
		expect(applied.position.y).toBe(20);
		expect(applied.position.x + applied.size.width / 2).toBeCloseTo(25, 9);
	});

	it("caps the scaled box at the frame and moves placement presets", () => {
		const stat = TEXT_PRESETS.find((preset) => preset.id === "stat")!;
		const big = applyTextPreset(textRegion(), stat);
		expect(big.size.width).toBe(100);
		expect(big.size.height).toBe(100);
		const lowerThird = TEXT_PRESETS.find((preset) => preset.id === "lowerThird")!;
		const placed = applyTextPreset(textRegion(), lowerThird);
		expect(placed.position.x + placed.size.width / 2).toBeCloseTo(22, 9);
		expect(placed.position.y + placed.size.height / 2).toBeCloseTo(85, 9);
	});

	it("clears a previous preset's look and keeps the user's colour when the preset has none", () => {
		const region = textRegion({ style: { ...DEFAULT_ANNOTATION_STYLE, color: "#ff0000" } });
		const sticker = applyTextPresetToRegion(region, "sticker");
		expect(sticker.style.color).toBe("#ffffff");
		expect(sticker.textFx?.strokeWidth).toBe(8);
		expect(sticker.textFx?.fontWeight).toBe(900);
		const title = applyTextPresetToRegion(
			{ ...sticker, style: { ...sticker.style, color: "#00ff00" } },
			"title",
		);
		expect(title.style.color).toBe("#00ff00");
		expect(title.textFx?.strokeWidth).toBe(0);
		expect(title.textFx?.fontWeight).toBeNull();
		expect(title.style.fontWeight).toBe("bold");
		expect(title.content).toBe("Hello");
		expect(title.startMs).toBe(0);
		expect(title.endMs).toBe(3000);
	});

	it("ignores unknown preset ids", () => {
		const region = textRegion();
		expect(applyTextPresetToRegion(region, "nope")).toBe(region);
	});

	it("matches every preset right after applying it, and nothing for plain text", () => {
		expect(matchTextPreset(textRegion())).toBeNull();
		for (const preset of TEXT_PRESETS) {
			const applied = applyTextPresetToRegion(textRegion(), preset.id);
			expect(matchTextPreset(applied)).toBe(preset.id);
		}
	});

	it("stops matching once a styled field is edited", () => {
		const applied = applyTextPresetToRegion(textRegion(), "neon");
		expect(matchTextPreset(patchRegionTextFx(applied, { glow: 0.5 }))).toBeNull();
	});
});
