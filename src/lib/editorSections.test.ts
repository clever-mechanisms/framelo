import { describe, expect, it } from "vitest";
import { EDITOR_EFFECT_SECTIONS, migrateEditorEffectSection } from "./editorSections";

describe("editor sections", () => {
	it("keeps the labeled tabs in rail order", () => {
		expect(EDITOR_EFFECT_SECTIONS).toEqual([
			"look",
			"zoom",
			"cursor",
			"camera",
			"captions",
			"keys",
			"audio",
		]);
	});

	it("migrates legacy section ids to their new tab", () => {
		expect(
			["scene", "frame", "crop", "settings", "webcam", "caption"].map(
				migrateEditorEffectSection,
			),
		).toEqual(["look", "look", "look", "look", "camera", "captions"]);
	});

	it("keeps current tabs and ignores anything unknown", () => {
		for (const tab of EDITOR_EFFECT_SECTIONS) expect(migrateEditorEffectSection(tab)).toBe(tab);
		expect(migrateEditorEffectSection("billing")).toBeUndefined();
		expect(migrateEditorEffectSection("toString")).toBeUndefined();
		expect(migrateEditorEffectSection(undefined)).toBeUndefined();
	});
});
