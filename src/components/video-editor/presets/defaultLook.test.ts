import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeProjectEditor } from "@/lib/project/projectPersistence";
import type { ColorGrade } from "@/lib/scene/frame/colorGrade";
import type { FrameBorderSettings, FrameShadowDetail } from "@/lib/scene/frame/frameStyle";
import { DEFAULT_AUTO_CAPTION_SETTINGS } from "@/lib/scene/model/captions";
import { DEFAULT_CROP_REGION } from "@/lib/scene/model/framing";
import {
	EDITOR_DEFAULT_LOOK_STORAGE_KEY,
	getNewRecordingLookSnapshot,
	loadDefaultLookId,
	loadNewRecordingLookSnapshot,
	normalizeDefaultLookId,
	reconcileDefaultLookId,
	resetDefaultLookCacheForTests,
	resolveDefaultLook,
	saveDefaultLookId,
} from "./defaultLook";
import {
	DEFAULT_EDITOR_PREFERENCES,
	type EditorPreset,
	type EditorPresetSnapshot,
	loadEditorPresets,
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

function stubElectronSettings(initial: Record<string, unknown> = {}) {
	const store = new Map(Object.entries(initial));
	Object.defineProperty(globalThis, "electronAPI", {
		configurable: true,
		value: {
			getAppSetting: (key: string) => (store.has(key) ? store.get(key) : null),
			setAppSetting: (key: string, value: unknown) => {
				store.set(key, value);
				return true;
			},
		},
	});
	return store;
}

beforeEach(() => {
	resetDefaultLookCacheForTests();
});

afterEach(() => {
	vi.unstubAllGlobals();
	Reflect.deleteProperty(globalThis, "electronAPI");
	resetDefaultLookCacheForTests();
});

describe("default look selection (Cap PresetsStore.default)", () => {
	const looks = [
		makeLook("a"),
		makeLook("b", { padding: { ...DEFAULT_EDITOR_PREFERENCES.padding, top: 3 } }),
		makeLook("c"),
	];

	it("resolves the default look by id, like get_default_preset", () => {
		expect(resolveDefaultLook(looks, "b")).toBe(looks[1]);
		expect(resolveDefaultLook(looks, "b")).toBe(resolveDefaultLook(looks, "b"));
	});

	it("resolves nothing without a default, with a stale id or without looks", () => {
		expect(resolveDefaultLook(looks, null)).toBeNull();
		expect(resolveDefaultLook(looks, "deleted")).toBeNull();
		expect(resolveDefaultLook([], "a")).toBeNull();
	});

	it("keeps the default when other looks are deleted or reordered", () => {
		expect(reconcileDefaultLookId("b", [looks[2], looks[1]])).toBe("b");
		expect(
			reconcileDefaultLookId(
				"b",
				looks.filter((look) => look.id !== "a"),
			),
		).toBe("b");
	});

	it("clears the default when its look is deleted", () => {
		expect(
			reconcileDefaultLookId(
				"b",
				looks.filter((look) => look.id !== "b"),
			),
		).toBeNull();
		expect(reconcileDefaultLookId("b", [])).toBeNull();
		expect(reconcileDefaultLookId(null, looks)).toBeNull();
	});

	it("normalizes stored ids", () => {
		expect(normalizeDefaultLookId("  look-1 ")).toBe("look-1");
		expect(normalizeDefaultLookId("")).toBeNull();
		expect(normalizeDefaultLookId("   ")).toBeNull();
		expect(normalizeDefaultLookId(3)).toBeNull();
		expect(normalizeDefaultLookId({ id: "x" })).toBeNull();
		expect(normalizeDefaultLookId(undefined)).toBeNull();
	});
});

describe("a default look applied to a new recording", () => {
	const snapshot = makeSnapshot({
		wallpaper: "#123456",
		aspectRatio: "9:16",
		colorGrade: GRADE,
		frameBorder: BORDER,
		frameShadow: SHADOW,
		cropRegion: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
		autoCaptionSettings: { ...DEFAULT_AUTO_CAPTION_SETTINGS, enabled: true, fontSize: 40 },
	});

	it("keeps the look's style, aspect ratio and caption style", () => {
		const fresh = getNewRecordingLookSnapshot(snapshot);
		expect(fresh.wallpaper).toBe("#123456");
		expect(fresh.aspectRatio).toBe("9:16");
		expect(fresh.colorGrade).toEqual(GRADE);
		expect(fresh.frameBorder).toEqual(BORDER);
		expect(fresh.frameShadow).toEqual(SHADOW);
		expect(fresh.autoCaptionSettings.fontSize).toBe(40);
	});

	it("starts uncropped with captions off until they are generated", () => {
		const fresh = getNewRecordingLookSnapshot(snapshot);
		expect(fresh.cropRegion).toEqual(DEFAULT_CROP_REGION);
		expect(fresh.autoCaptionSettings.enabled).toBe(false);
	});

	it("changes nothing else, does not mutate the look and is idempotent", () => {
		const before = JSON.stringify(snapshot);
		const fresh = getNewRecordingLookSnapshot(snapshot);
		expect(JSON.stringify(snapshot)).toBe(before);
		expect(getNewRecordingLookSnapshot(fresh)).toEqual(fresh);
		const { cropRegion: _a, autoCaptionSettings: _b, ...rest } = fresh;
		const { cropRegion: _c, autoCaptionSettings: _d, ...original } = snapshot;
		expect(rest).toEqual(original);
	});

	it("reaches the project editor state both exporters render from", () => {
		const editor = normalizeProjectEditor(getNewRecordingLookSnapshot(snapshot));
		expect(editor.colorGrade).toEqual(GRADE);
		expect(editor.frameBorder).toEqual(BORDER);
		expect(editor.frameShadow).toEqual(SHADOW);
		expect(editor.wallpaper).toBe("#123456");
		expect(editor.aspectRatio).toBe("9:16");
		expect(editor.cropRegion).toEqual(DEFAULT_CROP_REGION);
	});
});

describe("default look storage", () => {
	it("starts with no default", () => {
		vi.stubGlobal("localStorage", createStorageMock());
		expect(loadDefaultLookId()).toBeNull();
	});

	it("saves, clears and notifies through localStorage", () => {
		const storage = createStorageMock();
		vi.stubGlobal("localStorage", storage);
		expect(saveDefaultLookId("look-1")).toBe(true);
		expect(storage.getItem(EDITOR_DEFAULT_LOOK_STORAGE_KEY)).toBe('"look-1"');
		resetDefaultLookCacheForTests();
		expect(loadDefaultLookId()).toBe("look-1");
		expect(saveDefaultLookId(null)).toBe(true);
		resetDefaultLookCacheForTests();
		expect(loadDefaultLookId()).toBeNull();
	});

	it("prefers Electron app settings when available", () => {
		vi.stubGlobal("localStorage", createStorageMock());
		const settings = stubElectronSettings({ [EDITOR_DEFAULT_LOOK_STORAGE_KEY]: "from-app" });
		expect(loadDefaultLookId()).toBe("from-app");
		expect(saveDefaultLookId("next")).toBe(true);
		expect(settings.get(EDITOR_DEFAULT_LOOK_STORAGE_KEY)).toBe("next");
		expect(loadDefaultLookId()).toBe("next");
	});

	it("keeps a cleared default cleared in app settings even if localStorage still holds an id", () => {
		const storage = createStorageMock({ [EDITOR_DEFAULT_LOOK_STORAGE_KEY]: '"stale"' });
		storage.setItem = () => {
			throw new Error("quota exceeded");
		};
		vi.stubGlobal("localStorage", storage);
		const settings = stubElectronSettings({ [EDITOR_DEFAULT_LOOK_STORAGE_KEY]: "stale" });
		expect(saveDefaultLookId(null)).toBe(true);
		expect(settings.get(EDITOR_DEFAULT_LOOK_STORAGE_KEY)).toBe("");
		resetDefaultLookCacheForTests();
		expect(loadDefaultLookId()).toBeNull();
	});

	it("ignores malformed stored values", () => {
		vi.stubGlobal(
			"localStorage",
			createStorageMock({ [EDITOR_DEFAULT_LOOK_STORAGE_KEY]: "{not json" }),
		);
		expect(loadDefaultLookId()).toBeNull();
	});

	it("reports a failed save and keeps the previous choice", () => {
		const storage = createStorageMock();
		storage.setItem = () => {
			throw new Error("quota exceeded");
		};
		vi.stubGlobal("localStorage", storage);
		expect(saveDefaultLookId("look-1")).toBe(false);
		expect(loadDefaultLookId()).toBeNull();
	});

	it("loads the new-recording snapshot only while the default look exists", () => {
		vi.stubGlobal("localStorage", createStorageMock());
		const looks = [makeLook("a", { wallpaper: "#ABCDEF" }), makeLook("b")];
		expect(loadNewRecordingLookSnapshot(looks)).toBeNull();
		saveDefaultLookId("a");
		expect(loadNewRecordingLookSnapshot(looks)?.wallpaper).toBe("#ABCDEF");
		expect(loadNewRecordingLookSnapshot([looks[1]])).toBeNull();
	});

	it("carries a stored default look's grade, border and shadow detail to a new recording", () => {
		vi.stubGlobal("localStorage", createStorageMock());
		saveEditorPresets([
			makeLook("graded", { colorGrade: GRADE, frameBorder: BORDER, frameShadow: SHADOW }),
			makeLook("plain"),
		]);
		saveDefaultLookId("graded");
		resetDefaultLookCacheForTests();
		const fresh = loadNewRecordingLookSnapshot(loadEditorPresets());
		expect(fresh?.colorGrade).toEqual(GRADE);
		expect(fresh?.frameBorder).toEqual(BORDER);
		expect(fresh?.frameShadow).toEqual(SHADOW);
	});
});
