import { describe, expect, it } from "vitest";
import { normalizeProjectEditor } from "@/lib/project/projectPersistence";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import { rippleRegions } from "@/lib/scene/model/clipSequence";
import type { ClipRegion } from "@/lib/scene/model/clips";
import { sampleTextAnimationFrame } from "@/lib/scene/textFx/textAnimation";
import { DEFAULT_TEXT_FX, usesTextFx } from "@/lib/scene/textFx/textFx";

const LEGACY_TEXT = {
	id: "legacy",
	startMs: 1000,
	endMs: 4000,
	type: "text",
	content: "Old project",
	position: { x: 10, y: 10 },
	size: { width: 30, height: 20 },
	style: { color: "#ffffff", fontSize: 32 },
	zIndex: 1,
};

describe("text fx persistence", () => {
	it("old projects without fx load exactly as before (no textFx key)", () => {
		const [annotation] = normalizeProjectEditor({
			annotationRegions: [LEGACY_TEXT] as never,
		}).annotationRegions;
		expect("textFx" in annotation).toBe(false);
		expect(Object.keys(annotation).sort()).toEqual(
			[
				"blurColor",
				"blurIntensity",
				"content",
				"endMs",
				"figureData",
				"id",
				"imageContent",
				"position",
				"size",
				"startMs",
				"style",
				"textContent",
				"trackIndex",
				"type",
				"zIndex",
			].sort(),
		);
		expect(JSON.stringify(annotation)).not.toContain("textFx");
	});

	it("an old project of every annotation type stays on the original renderers and is stable on reload", () => {
		const oldProject = {
			annotationRegions: [
				LEGACY_TEXT,
				{
					...LEGACY_TEXT,
					id: "legacy-bg",
					content: "Line one\nline two",
					style: {
						color: "#111111",
						backgroundColor: "#ffe14d",
						fontSize: 48,
						fontWeight: "bold",
						textAlign: "left",
						textDecoration: "underline",
					},
				},
				{ ...LEGACY_TEXT, id: "img", type: "image", content: "" },
				{ ...LEGACY_TEXT, id: "fig", type: "figure", content: "" },
				{ ...LEGACY_TEXT, id: "blur", type: "blur", content: "", blurIntensity: 12 },
			],
		};
		const editor = normalizeProjectEditor(oldProject as never);
		expect(editor.annotationRegions).toHaveLength(5);
		for (const annotation of editor.annotationRegions) {
			expect("textFx" in annotation).toBe(false);
			expect(usesTextFx(annotation)).toBe(false);
		}
		// Saving and reopening changes nothing, so the project is not marked dirty.
		const reloaded = normalizeProjectEditor(JSON.parse(JSON.stringify(editor)));
		expect(reloaded.annotationRegions).toEqual(editor.annotationRegions);
		expect(JSON.stringify(reloaded)).not.toContain("textFx");
	});

	it("keeps valid fx through save and reload", () => {
		const textFx = { ...DEFAULT_TEXT_FX, animationIn: "words", glow: 0.5, fontWeight: 800 };
		const editor = normalizeProjectEditor({
			annotationRegions: [{ ...LEGACY_TEXT, textFx }] as never,
		});
		expect(editor.annotationRegions[0].textFx).toEqual(textFx);
		const reloaded = normalizeProjectEditor(JSON.parse(JSON.stringify(editor)));
		expect(reloaded.annotationRegions).toEqual(editor.annotationRegions);
	});

	it("repairs partial or hostile fx and drops neutral ones", () => {
		const editor = normalizeProjectEditor({
			annotationRegions: [
				{ ...LEGACY_TEXT, id: "partial", textFx: { animationOut: "bounce", shadow: 9 } },
				{ ...LEGACY_TEXT, id: "neutral", textFx: { ...DEFAULT_TEXT_FX } },
				{ ...LEGACY_TEXT, id: "junk", textFx: "fade" },
			] as never,
		});
		const [partial, neutral, junk] = editor.annotationRegions;
		expect(partial.textFx).toEqual({ ...DEFAULT_TEXT_FX, animationOut: "bounce", shadow: 1 });
		expect("textFx" in neutral).toBe(false);
		expect("textFx" in junk).toBe(false);
	});

	it("keeps fx when the loaded clip sequence shifts the annotation", () => {
		const editor = normalizeProjectEditor({
			clipRegions: [
				{ id: "a", startMs: 0, endMs: 2000, speed: 1 },
				{ id: "b", startMs: 3000, endMs: 6000, sourceStartMs: 5000, speed: 1 },
			],
			annotationRegions: [
				{
					...LEGACY_TEXT,
					startMs: 3500,
					endMs: 4500,
					textFx: { animationIn: "slideUp" },
				},
			] as never,
		});
		expect(editor.annotationRegions[0]).toMatchObject({
			startMs: 2500,
			endMs: 3500,
			textFx: { ...DEFAULT_TEXT_FX, animationIn: "slideUp" },
		});
	});

	it("an edit that trims the start replays the enter edge at the new start", () => {
		const before: ClipRegion[] = [{ id: "c", startMs: 0, endMs: 10_000, speed: 1 }];
		const after: ClipRegion[] = [
			{ id: "c", startMs: 0, endMs: 8000, sourceStartMs: 2000, speed: 1 },
		];
		const annotation = {
			id: "t",
			startMs: 1000,
			endMs: 5000,
			textFx: { ...DEFAULT_TEXT_FX, animationIn: "fade" as const, animationInDuration: 0.5 },
		} as Pick<AnnotationRegion, "id" | "startMs" | "endMs" | "textFx">;
		const [rippled] = rippleRegions([annotation], before, after);
		expect(rippled.startMs).toBe(0);
		expect(rippled.endMs).toBe(3000);
		expect(rippled.textFx).toBe(annotation.textFx);
		const fx = rippled.textFx!;
		const at = (time: number, region: { startMs: number; endMs: number }) =>
			sampleTextAnimationFrame(fx, time, region.startMs, region.endMs, 32);
		// The same relative instant samples the same frame before and after the edit.
		expect(at(250, rippled)).toEqual(at(1250, annotation));
	});
});
