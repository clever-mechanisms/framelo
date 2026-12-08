import { describe, expect, it } from "vitest";
import { DEFAULT_AUTO_CAPTION_SETTINGS } from "@/lib/scene/model/captions";
import { ADVANCED_VERTICAL_PADDING_MAX, DEFAULT_CROP_REGION } from "@/lib/scene/model/framing";
import {
	DEFAULT_EDITOR_PREFERENCES,
	type EditorPreset,
	type EditorPresetSnapshot,
	normalizeEditorPresetSnapshot,
} from "./editorPreferences";
import {
	importEditorPresetIntoList,
	renameEditorPresetInList,
	updateEditorPresetInList,
} from "./editorPresetOps";
import {
	deduplicateLookName,
	FRAMELO_LOOK_FORMAT,
	FRAMELO_LOOK_SCHEMA_VERSION,
	getLookExportFileName,
	MAX_LOOK_IMPORT_BYTES,
	parseImportedLookJson,
	serializeLookForExport,
} from "./lookTransfer";

function makeSnapshot(overrides: Partial<EditorPresetSnapshot> = {}): EditorPresetSnapshot {
	return normalizeEditorPresetSnapshot({
		...DEFAULT_EDITOR_PREFERENCES,
		cropRegion: DEFAULT_CROP_REGION,
		autoCaptionSettings: DEFAULT_AUTO_CAPTION_SETTINGS,
		...overrides,
	});
}

function makePreset(
	id: string,
	name: string,
	overrides: Partial<EditorPresetSnapshot> = {},
): EditorPreset {
	return {
		id,
		name,
		createdAt: "2026-10-01T00:00:00.000Z",
		updatedAt: "2026-10-01T00:00:00.000Z",
		snapshot: makeSnapshot(overrides),
	};
}

describe("look export serialization and filename", () => {
	it("serializes a versioned JSON payload that round-trips cleanly", () => {
		const preset = makePreset("look-1", "My Brand", {
			wallpaper: "data:image/webp;base64,UklGRh4AAABXRUJQ",
			backgroundBlur: 3.5,
			borderRadius: 16,
			shadowIntensity: 0.75,
			padding: { top: 40, bottom: 180, left: 20, right: 20, linked: false },
		});

		const exported = serializeLookForExport(preset, "2026-12-08T12:00:00.000Z");
		const parsedRaw = JSON.parse(exported) as Record<string, unknown>;
		expect(parsedRaw.format).toBe(FRAMELO_LOOK_FORMAT);
		expect(parsedRaw.version).toBe(FRAMELO_LOOK_SCHEMA_VERSION);
		expect(parsedRaw.name).toBe("My Brand");
		expect(parsedRaw.exportedAt).toBe("2026-12-08T12:00:00.000Z");

		const imported = parseImportedLookJson(exported);
		expect(imported.ok).toBe(true);
		if (!imported.ok) return;
		expect(imported.name).toBe("My Brand");
		expect(imported.snapshot.wallpaper).toBe("data:image/webp;base64,UklGRh4AAABXRUJQ");
		expect(imported.snapshot.backgroundBlur).toBe(3.5);
		expect(imported.snapshot.padding).toEqual({
			top: 40,
			bottom: 180,
			left: 20,
			right: 20,
			linked: false,
		});
	});

	it("generates sanitized .framelo-look.json file names", () => {
		expect(getLookExportFileName("My Brand Look!")).toBe("my-brand-look.framelo-look.json");
		expect(getLookExportFileName("   ")).toBe("look.framelo-look.json");
	});
});

describe("look import JSON validation and sanitization", () => {
	it("rejects malformed, empty, or oversized JSON", () => {
		expect(parseImportedLookJson("")).toEqual({ ok: false, reason: "invalid_json" });
		expect(parseImportedLookJson("{not-json")).toEqual({ ok: false, reason: "invalid_json" });
		expect(parseImportedLookJson("[]")).toEqual({ ok: false, reason: "invalid_schema" });
		expect(parseImportedLookJson("x".repeat(MAX_LOOK_IMPORT_BYTES + 1))).toEqual({
			ok: false,
			reason: "file_too_large",
		});
	});

	it("rejects prototype-pollution keys at top level and nested inside snapshot", () => {
		const topLevelProto =
			'{"format":"framelo-look","version":1,"name":"Evil","__proto__":{"polluted":true},"snapshot":{}}';
		expect(parseImportedLookJson(topLevelProto)).toEqual({
			ok: false,
			reason: "unsafe_keys",
		});

		const nestedConstructor =
			'{"format":"framelo-look","version":1,"name":"Evil","snapshot":{"frameBorder":{"constructor":{"prototype":{"x":1}}}}}';
		expect(parseImportedLookJson(nestedConstructor)).toEqual({
			ok: false,
			reason: "unsafe_keys",
		});
	});

	it("rejects wrong format, unsupported version, empty name, or missing snapshot", () => {
		expect(
			parseImportedLookJson(
				JSON.stringify({ format: "other-app", version: 1, name: "A", snapshot: {} }),
			),
		).toEqual({ ok: false, reason: "invalid_schema" });
		expect(
			parseImportedLookJson(
				JSON.stringify({
					format: FRAMELO_LOOK_FORMAT,
					version: 2,
					name: "A",
					snapshot: {},
				}),
			),
		).toEqual({ ok: false, reason: "unsupported_version" });
		expect(
			parseImportedLookJson(
				JSON.stringify({
					format: FRAMELO_LOOK_FORMAT,
					version: 1,
					name: "   ",
					snapshot: {},
				}),
			),
		).toEqual({ ok: false, reason: "invalid_name" });
		expect(
			parseImportedLookJson(
				JSON.stringify({
					format: FRAMELO_LOOK_FORMAT,
					version: 1,
					name: "Valid",
					snapshot: null,
				}),
			),
		).toEqual({ ok: false, reason: "invalid_schema" });
	});

	it("rejects out-of-range numeric settings and unsafe wallpaper URIs", () => {
		const wrap = (snapshot: Record<string, unknown>) =>
			JSON.stringify({
				format: FRAMELO_LOOK_FORMAT,
				version: FRAMELO_LOOK_SCHEMA_VERSION,
				name: "Test",
				snapshot,
			});

		expect(parseImportedLookJson(wrap({ backgroundBlur: 99 }))).toEqual({
			ok: false,
			reason: "out_of_range",
		});
		expect(parseImportedLookJson(wrap({ borderRadius: -1 }))).toEqual({
			ok: false,
			reason: "out_of_range",
		});
		expect(parseImportedLookJson(wrap({ shadowIntensity: 5 }))).toEqual({
			ok: false,
			reason: "out_of_range",
		});
		expect(
			parseImportedLookJson(
				wrap({ padding: { top: ADVANCED_VERTICAL_PADDING_MAX + 1, linked: false } }),
			),
		).toEqual({ ok: false, reason: "out_of_range" });
		expect(parseImportedLookJson(wrap({ colorGrade: { contrast: 3 } }))).toEqual({
			ok: false,
			reason: "out_of_range",
		});
		expect(
			parseImportedLookJson(wrap({ cropRegion: { x: 0.7, y: 0, width: 0.5, height: 1 } })),
		).toEqual({ ok: false, reason: "out_of_range" });
		expect(parseImportedLookJson(wrap({ wallpaper: "javascript:alert(1)" }))).toEqual({
			ok: false,
			reason: "out_of_range",
		});
		expect(
			parseImportedLookJson(wrap({ wallpaper: "data:text/html;base64,PHNjcmlwdD4=" })),
		).toEqual({ ok: false, reason: "out_of_range" });
	});

	it("strips webcam footage fields and normalizes valid partial snapshots", () => {
		const raw = JSON.stringify({
			format: FRAMELO_LOOK_FORMAT,
			version: FRAMELO_LOOK_SCHEMA_VERSION,
			name: "  Team   Kit  ",
			snapshot: {
				wallpaper: "data:image/png;base64,iVBORw0KGgo=",
				borderRadius: 12,
				webcam: { size: 30, sourcePath: "/secret/webcam.mp4", visibleRanges: [] },
			},
		});
		const result = parseImportedLookJson(raw);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.name).toBe("Team Kit");
		expect(result.snapshot.borderRadius).toBe(12);
		expect("sourcePath" in result.snapshot.webcam).toBe(false);
		expect("visibleRanges" in result.snapshot.webcam).toBe(false);
	});

	it("preserves and validates Lane 2 caption studio and Lane 1 language fields across export/import", () => {
		const styledCaptions = {
			...DEFAULT_AUTO_CAPTION_SETTINGS,
			enabled: true,
			language: "uk",
			fontWeight: 800 as const,
			verticalPosition: "top" as const,
			bottomOffset: 10,
			backgroundColor: "#111827",
			backgroundOpacity: 0.78,
			strokeWidth: 3,
			strokeColor: "#000000",
			textShadow: true,
			uppercase: true,
			highlightMode: "pill" as const,
			activeTextColor: "#FFE066",
			highlightColor: "#6366F1",
		};
		const preset = makePreset("look-captions", "Caption Studio", {
			autoCaptionSettings: styledCaptions,
		});

		const exported = serializeLookForExport(preset, "2026-12-08T12:00:00.000Z");
		const imported = parseImportedLookJson(exported);
		expect(imported.ok).toBe(true);
		if (!imported.ok) return;
		expect(imported.snapshot.autoCaptionSettings).toEqual(styledCaptions);

		const wrapCaption = (autoCaptionSettings: unknown) =>
			JSON.stringify({
				format: FRAMELO_LOOK_FORMAT,
				version: FRAMELO_LOOK_SCHEMA_VERSION,
				name: "Bad Captions",
				snapshot: { autoCaptionSettings },
			});

		expect(parseImportedLookJson(wrapCaption("not-an-object"))).toEqual({
			ok: false,
			reason: "out_of_range",
		});
		expect(parseImportedLookJson(wrapCaption({ fontWeight: 500 }))).toEqual({
			ok: false,
			reason: "out_of_range",
		});
		expect(parseImportedLookJson(wrapCaption({ verticalPosition: "left" }))).toEqual({
			ok: false,
			reason: "out_of_range",
		});
		expect(parseImportedLookJson(wrapCaption({ highlightMode: "rainbow" }))).toEqual({
			ok: false,
			reason: "out_of_range",
		});
		expect(parseImportedLookJson(wrapCaption({ strokeWidth: 25 }))).toEqual({
			ok: false,
			reason: "out_of_range",
		});
		expect(
			parseImportedLookJson(wrapCaption({ backgroundColor: "javascript:alert(1)" })),
		).toEqual({
			ok: false,
			reason: "out_of_range",
		});
		expect(parseImportedLookJson(wrapCaption({ uppercase: "yes" }))).toEqual({
			ok: false,
			reason: "out_of_range",
		});
	});
});

describe("saved look rename, update, and import list operations", () => {
	it("renames a user look, trims whitespace, rejects empty or conflicting names", () => {
		const presets = [makePreset("a", "Brand"), makePreset("b", "Demo")];

		expect(renameEditorPresetInList(presets, "a", "   ")).toEqual({
			ok: false,
			reason: "name_required",
		});
		expect(renameEditorPresetInList(presets, "a", "demo")).toEqual({
			ok: false,
			reason: "duplicate_name",
		});
		expect(renameEditorPresetInList(presets, "missing-builtin", "Clean 2")).toEqual({
			ok: false,
			reason: "not_found",
		});

		const unchanged = renameEditorPresetInList(presets, "a", "  Brand  ");
		expect(unchanged.ok).toBe(true);
		if (unchanged.ok) expect(unchanged.changed).toBe(false);

		const renamed = renameEditorPresetInList(
			presets,
			"a",
			"  Brand   2026  ",
			"2026-12-08T10:00:00.000Z",
		);
		expect(renamed.ok).toBe(true);
		if (!renamed.ok) return;
		expect(renamed.changed).toBe(true);
		expect(renamed.name).toBe("Brand 2026");
		expect(renamed.presets[0]).toMatchObject({
			id: "a",
			name: "Brand 2026",
			updatedAt: "2026-12-08T10:00:00.000Z",
		});
	});

	it("updates an existing user look with current editor settings without mutating its id", () => {
		const presets = [makePreset("a", "Brand", { borderRadius: 8 }), makePreset("b", "Demo")];
		const updatedSnapshot = makeSnapshot({ borderRadius: 24, backgroundBlur: 4 });

		expect(updateEditorPresetInList(presets, "unknown", updatedSnapshot)).toEqual({
			ok: false,
			reason: "not_found",
		});

		const result = updateEditorPresetInList(
			presets,
			"b",
			updatedSnapshot,
			"2026-12-08T11:00:00.000Z",
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.name).toBe("Demo");
		expect(result.presets[0]).toMatchObject({
			id: "b",
			name: "Demo",
			updatedAt: "2026-12-08T11:00:00.000Z",
		});
		expect(result.presets[0].snapshot.borderRadius).toBe(24);
		expect(result.presets[0].snapshot.backgroundBlur).toBe(4);
	});

	it("deduplicates look names and assigns a fresh id on import", () => {
		const existing = [
			makePreset("existing-id", "My Brand"),
			makePreset("id-2", "My Brand (2)"),
		];
		expect(deduplicateLookName("Fresh", existing)).toBe("Fresh");
		expect(deduplicateLookName("my brand", existing)).toBe("my brand (3)");

		const exported = serializeLookForExport(existing[0]);
		const imported = importEditorPresetIntoList(existing, exported, {
			id: "imported-uuid",
			timestamp: "2026-12-08T12:30:00.000Z",
		});
		expect(imported.ok).toBe(true);
		if (!imported.ok) return;
		expect(imported.preset.id).toBe("imported-uuid");
		expect(imported.preset.name).toBe("My Brand (3)");
		expect(imported.presets).toHaveLength(3);
	});
});
