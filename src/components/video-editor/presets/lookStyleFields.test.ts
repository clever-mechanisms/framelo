import { afterEach, describe, expect, it, vi } from "vitest";
import { createProjectData, normalizeProjectEditor } from "@/lib/project/projectPersistence";
import { type ColorGrade, DEFAULT_COLOR_GRADE } from "@/lib/scene/frame/colorGrade";
import { DEFAULT_DEVICE_FRAME, type DeviceFrameSettings } from "@/lib/scene/frame/deviceFrame";
import {
	DEFAULT_FRAME_BORDER,
	DEFAULT_FRAME_SHADOW,
	type FrameBorderSettings,
	type FrameShadowDetail,
} from "@/lib/scene/frame/frameStyle";
import { DEFAULT_AUTO_CAPTION_SETTINGS } from "@/lib/scene/model/captions";
import { DEFAULT_CROP_REGION } from "@/lib/scene/model/framing";
import {
	DEFAULT_EDITOR_PREFERENCES,
	EDITOR_PRESETS_STORAGE_KEY,
	type EditorPreset,
	type EditorPresetSnapshot,
	loadEditorPreferences,
	loadEditorPresets,
	normalizeEditorPreferences,
	saveEditorPreferences,
	saveEditorPresets,
	serializeEditorPresetSnapshot,
} from "./editorPreferences";

const GRADE: ColorGrade = {
	preset: "custom",
	intensity: 0.8,
	exposure: 0.1,
	contrast: 0.2,
	saturation: -0.3,
	temperature: 0.4,
	tint: -0.1,
	fade: 0.25,
	splitTone: 0.5,
	vignette: 0.3,
	grain: 0.15,
};
const BORDER: FrameBorderSettings = { enabled: true, width: 4, color: "#336699", opacity: 0.5 };
const SHADOW: FrameShadowDetail = { size: 1.5, opacity: 0.75, blur: 1.25 };

function makeSnapshot(overrides: Partial<EditorPresetSnapshot> = {}): EditorPresetSnapshot {
	return JSON.parse(
		serializeEditorPresetSnapshot({
			...DEFAULT_EDITOR_PREFERENCES,
			cropRegion: DEFAULT_CROP_REGION,
			autoCaptionSettings: DEFAULT_AUTO_CAPTION_SETTINGS,
			...overrides,
		} as EditorPresetSnapshot),
	) as EditorPresetSnapshot;
}

function makeLook(id: string, overrides: Partial<EditorPresetSnapshot> = {}): EditorPreset {
	return {
		id,
		name: `Look ${id}`,
		createdAt: "2026-10-01T00:00:00.000Z",
		updatedAt: "2026-10-01T00:00:00.000Z",
		snapshot: makeSnapshot(overrides),
	};
}

function createStorageMock(initial: Record<string, string> = {}): Storage {
	const store = new Map(Object.entries(initial));
	return {
		get length() {
			return store.size;
		},
		clear: () => store.clear(),
		getItem: (key) => store.get(key) ?? null,
		key: (index) => Array.from(store.keys())[index] ?? null,
		removeItem: (key) => {
			store.delete(key);
		},
		setItem: (key, value) => {
			store.set(key, value);
		},
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("looks and editor preferences include color grade, frame border and shadow detail", () => {
	it("keeps them in saved looks", () => {
		const snapshot = makeSnapshot({
			colorGrade: GRADE,
			frameBorder: BORDER,
			frameShadow: SHADOW,
		});
		expect(snapshot.colorGrade).toEqual(GRADE);
		expect(snapshot.frameBorder).toEqual(BORDER);
		expect(snapshot.frameShadow).toEqual(SHADOW);
	});

	it("fills defaults into looks saved before they existed, so those looks still match", () => {
		const current = makeSnapshot();
		const {
			colorGrade: _grade,
			frameBorder: _border,
			frameShadow: _shadow,
			...legacy
		} = current;
		const legacySnapshot = legacy as EditorPresetSnapshot;
		expect(serializeEditorPresetSnapshot(legacySnapshot)).toBe(
			serializeEditorPresetSnapshot(current),
		);
		expect(serializeEditorPresetSnapshot(legacySnapshot)).not.toBe(
			serializeEditorPresetSnapshot({ ...current, colorGrade: GRADE }),
		);
	});

	it("loads a stored legacy look with default grade, border and shadow", () => {
		const {
			colorGrade: _g,
			frameBorder: _b,
			frameShadow: _s,
			...legacy
		} = makeSnapshot({
			wallpaper: "#222222",
		});
		vi.stubGlobal(
			"localStorage",
			createStorageMock({
				[EDITOR_PRESETS_STORAGE_KEY]: JSON.stringify([
					{ ...makeLook("legacy"), snapshot: legacy },
				]),
			}),
		);
		const [look] = loadEditorPresets();
		expect(look?.snapshot.wallpaper).toBe("#222222");
		expect(look?.snapshot.colorGrade).toEqual(DEFAULT_COLOR_GRADE);
		expect(look?.snapshot.frameBorder).toEqual(DEFAULT_FRAME_BORDER);
		expect(look?.snapshot.frameShadow).toEqual(DEFAULT_FRAME_SHADOW);
	});

	it("round-trips them through stored looks, which still match after a reload", () => {
		vi.stubGlobal("localStorage", createStorageMock());
		const look = makeLook("graded", {
			colorGrade: GRADE,
			frameBorder: BORDER,
			frameShadow: SHADOW,
		});
		expect(saveEditorPresets([look])).toBe(true);
		const [loaded] = loadEditorPresets();
		expect(loaded?.snapshot.colorGrade).toEqual(GRADE);
		expect(loaded?.snapshot.frameBorder).toEqual(BORDER);
		expect(loaded?.snapshot.frameShadow).toEqual(SHADOW);
		expect(serializeEditorPresetSnapshot(loaded?.snapshot as EditorPresetSnapshot)).toBe(
			serializeEditorPresetSnapshot(look.snapshot),
		);
	});

	it("fills a partial or out-of-range stored grade, border and shadow field by field", () => {
		vi.stubGlobal(
			"localStorage",
			createStorageMock({
				[EDITOR_PRESETS_STORAGE_KEY]: JSON.stringify([
					{
						...makeLook("partial"),
						snapshot: {
							...makeSnapshot(),
							colorGrade: { contrast: 0.3, saturation: 9 },
							frameBorder: { enabled: true, color: "#f00", width: "wide" },
							frameShadow: { blur: 2, size: -1 },
						},
					},
				]),
			}),
		);
		const [look] = loadEditorPresets();
		expect(look?.snapshot.colorGrade).toEqual({
			...DEFAULT_COLOR_GRADE,
			preset: "custom",
			contrast: 0.3,
			saturation: 1,
		});
		expect(look?.snapshot.frameBorder).toEqual({
			...DEFAULT_FRAME_BORDER,
			enabled: true,
			color: "#FF0000",
		});
		expect(look?.snapshot.frameShadow).toEqual({ ...DEFAULT_FRAME_SHADOW, blur: 2, size: 0 });
	});

	it("remembers them as last-used editor settings", () => {
		vi.stubGlobal("localStorage", createStorageMock());
		saveEditorPreferences({ colorGrade: GRADE, frameBorder: BORDER, frameShadow: SHADOW });
		const loaded = loadEditorPreferences();
		expect(loaded.colorGrade).toEqual(GRADE);
		expect(loaded.frameBorder).toEqual(BORDER);
		expect(loaded.frameShadow).toEqual(SHADOW);
	});

	it("leaves old projects as they were: remembered settings never reach a loaded project", () => {
		vi.stubGlobal("localStorage", createStorageMock());
		saveEditorPreferences({
			colorGrade: GRADE,
			frameBorder: BORDER,
			frameShadow: SHADOW,
			aspectRatio: "9:16",
		});
		expect(loadEditorPreferences().colorGrade).toEqual(GRADE);
		// A project editor block saved before grade, border and shadow detail existed.
		const legacyProjectEditor = {
			wallpaper: "#112233",
			shadowIntensity: 0.4,
			padding: 30,
			borderRadius: 8,
			aspectRatio: "16:9",
		};
		const loaded = normalizeProjectEditor(JSON.parse(JSON.stringify(legacyProjectEditor)));
		expect(loaded.colorGrade).toEqual(DEFAULT_COLOR_GRADE);
		expect(loaded.frameBorder).toEqual(DEFAULT_FRAME_BORDER);
		expect(loaded.frameShadow).toEqual(DEFAULT_FRAME_SHADOW);
		expect(loaded.aspectRatio).toBe("16:9");
		// Same render state as the project with those fields written out at their defaults.
		expect(loaded).toEqual(
			normalizeProjectEditor({
				...legacyProjectEditor,
				colorGrade: DEFAULT_COLOR_GRADE,
				frameBorder: DEFAULT_FRAME_BORDER,
				frameShadow: DEFAULT_FRAME_SHADOW,
			}),
		);
		// Resaving it does not pick up the remembered look either.
		expect(createProjectData("/clip.mp4", loaded).editor).toMatchObject({
			colorGrade: DEFAULT_COLOR_GRADE,
			frameBorder: DEFAULT_FRAME_BORDER,
			frameShadow: DEFAULT_FRAME_SHADOW,
		});
	});

	it("defaults them for preferences saved before they existed and for invalid values", () => {
		const legacy = normalizeEditorPreferences({ wallpaper: "#111111" });
		expect(legacy.colorGrade).toEqual(DEFAULT_COLOR_GRADE);
		expect(legacy.frameBorder).toEqual(DEFAULT_FRAME_BORDER);
		expect(legacy.frameShadow).toEqual(DEFAULT_FRAME_SHADOW);
		const invalid = normalizeEditorPreferences({
			colorGrade: "warm",
			frameBorder: 7,
			frameShadow: null,
		});
		expect(invalid.colorGrade).toEqual(DEFAULT_COLOR_GRADE);
		expect(invalid.frameBorder).toEqual(DEFAULT_FRAME_BORDER);
		expect(invalid.frameShadow).toEqual(DEFAULT_FRAME_SHADOW);
	});
});

describe("looks and editor preferences include the window frame (B4)", () => {
	const FRAME: DeviceFrameSettings = {
		style: "browser",
		theme: "light",
		url: "framelo.app",
		title: "Demo",
	};

	it("keeps it in saved looks and as a last-used setting", () => {
		expect(makeSnapshot({ deviceFrame: FRAME }).deviceFrame).toEqual(FRAME);
		vi.stubGlobal("localStorage", createStorageMock());
		saveEditorPreferences({ deviceFrame: FRAME });
		expect(loadEditorPreferences().deviceFrame).toEqual(FRAME);
	});

	it("fills no frame into looks and preferences saved before it existed, so they still match", () => {
		const current = makeSnapshot();
		expect(current.deviceFrame).toEqual(DEFAULT_DEVICE_FRAME);
		const { deviceFrame: _frame, ...legacy } = current;
		expect(serializeEditorPresetSnapshot(legacy as EditorPresetSnapshot)).toBe(
			serializeEditorPresetSnapshot(current),
		);
		expect(serializeEditorPresetSnapshot(legacy as EditorPresetSnapshot)).not.toBe(
			serializeEditorPresetSnapshot({ ...current, deviceFrame: FRAME }),
		);
		expect(normalizeEditorPreferences({ wallpaper: "#111111" }).deviceFrame).toEqual(
			DEFAULT_DEVICE_FRAME,
		);
		expect(normalizeEditorPreferences({ deviceFrame: "macbook" }).deviceFrame).toEqual(
			DEFAULT_DEVICE_FRAME,
		);
	});

	it("never reaches a loaded project", () => {
		vi.stubGlobal("localStorage", createStorageMock());
		saveEditorPreferences({ deviceFrame: FRAME });
		const loaded = normalizeProjectEditor({ wallpaper: "#112233", padding: 30 });
		expect(loaded.deviceFrame).toEqual(DEFAULT_DEVICE_FRAME);
	});
});
