import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_KEYSTROKE_OVERLAY } from "@/lib/keystrokeOverlay";
import { DEFAULT_AUTO_CAPTION_SETTINGS } from "@/lib/scene/model/captions";
import { DEFAULT_CROP_REGION } from "@/lib/scene/model/framing";
import { sceneSettingsToProjectFields } from "@/lib/scene/sceneProjectFields";
import { DEFAULT_SCENE_SETTINGS, normalizeSceneSettings } from "@/lib/scene/sceneSettings";
import {
	applyEditorPresetSnapshot,
	createEditorPresetSnapshot,
	DEFAULT_EDITOR_PREFERENCES,
	EDITOR_PREFERENCES_STORAGE_KEY,
	EDITOR_PRESETS_STORAGE_KEY,
	loadEditorPreferences,
	loadEditorPresets,
	normalizeEditorPreferences,
	saveEditorPreferences,
	saveEditorPresets,
	sceneSettingsFromEditorPreferences,
} from "./editorPreferences";

describe("border radius preferences", () => {
	it("migrates legacy pixels once and marks the stored unit", () => {
		expect(normalizeEditorPreferences({ borderRadius: 54 })).toMatchObject({
			borderRadius: 5,
			borderRadiusUnit: "percent",
		});
		expect(
			normalizeEditorPreferences({ borderRadius: 8, borderRadiusUnit: "percent" }),
		).toMatchObject({ borderRadius: 8, borderRadiusUnit: "percent" });
	});

	it("replaces a legacy zero radius with the default", () => {
		expect(normalizeEditorPreferences({ borderRadius: 0 }).borderRadius).toBe(8);
	});
});

function createStorageMock(initialValues: Record<string, string> = {}): Storage {
	const store = new Map(Object.entries(initialValues));

	return {
		get length() {
			return store.size;
		},
		clear() {
			store.clear();
		},
		getItem(key) {
			return store.get(key) ?? null;
		},
		key(index) {
			return Array.from(store.keys())[index] ?? null;
		},
		removeItem(key) {
			store.delete(key);
		},
		setItem(key, value) {
			store.set(key, value);
		},
	};
}

function stubElectronSettings(initialValues: Record<string, unknown> = {}) {
	const store = new Map(Object.entries(initialValues));

	Object.defineProperty(globalThis, "electronAPI", {
		configurable: true,
		value: {
			getAppSetting: (key: string) => (store.has(key) ? store.get(key) : null),
			setAppSetting: (key: string, value: unknown) => {
				store.set(key, value);
				return true;
			},
		} as Pick<Window["electronAPI"], "getAppSetting" | "setAppSetting">,
	});

	return store;
}

describe("editorPreferences", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		Reflect.deleteProperty(globalThis, "electronAPI");
	});

	it("normalizes invalid values back to safe defaults", () => {
		expect(
			normalizeEditorPreferences({
				wallpaper: 123,
				showCursor: "yes",
				cropRegion: { x: 2, width: -1 },
				aspectRatio: "bad-value",
				customAspectWidth: "0",
				customAspectHeight: "",
				customWallpapers: "not-an-array",
			}),
		).toMatchObject({
			wallpaper: DEFAULT_EDITOR_PREFERENCES.wallpaper,
			showCursor: DEFAULT_EDITOR_PREFERENCES.showCursor,
			aspectRatio: DEFAULT_EDITOR_PREFERENCES.aspectRatio,
			cursorStyle: DEFAULT_EDITOR_PREFERENCES.cursorStyle,
			cursorSize: DEFAULT_EDITOR_PREFERENCES.cursorSize,
			customAspectWidth: DEFAULT_EDITOR_PREFERENCES.customAspectWidth,
			customAspectHeight: DEFAULT_EDITOR_PREFERENCES.customAspectHeight,
			customWallpapers: DEFAULT_EDITOR_PREFERENCES.customWallpapers,
		});
	});

	it("defaults MP4 exports to source quality", () => {
		expect(DEFAULT_EDITOR_PREFERENCES.exportQuality).toBe("source");
	});

	it("defaults cursor preferences to Tahoe at 2.5x with gentler sway", () => {
		expect(DEFAULT_EDITOR_PREFERENCES.cursorStyle).toBe("tahoe");
		expect(DEFAULT_EDITOR_PREFERENCES.cursorSize).toBe(2.5);
		expect(DEFAULT_EDITOR_PREFERENCES.cursorSway).toBe(0.4);
	});

	it("ignores the removed export pipeline preference", () => {
		expect(DEFAULT_EDITOR_PREFERENCES).not.toHaveProperty("exportPipelineModel");
		const normalized = normalizeEditorPreferences({
			exportPipelineModel: "legacy",
			exportQuality: "high",
		});
		expect(normalized).not.toHaveProperty("exportPipelineModel");
		expect(normalized.exportQuality).toBe("high");
	});

	it("ignores the removed export backend preference", () => {
		expect(DEFAULT_EDITOR_PREFERENCES).not.toHaveProperty("exportBackendPreference");
		const localStorage = createStorageMock({
			[EDITOR_PREFERENCES_STORAGE_KEY]: JSON.stringify({
				exportBackendPreference: "webcodecs",
				exportQuality: "high",
			}),
		});
		vi.stubGlobal("localStorage", localStorage);

		expect(loadEditorPreferences()).toEqual({
			...DEFAULT_EDITOR_PREFERENCES,
			exportQuality: "high",
		});
		saveEditorPreferences({ exportEncodingMode: "quality" });
		const saved = JSON.parse(localStorage.getItem(EDITOR_PREFERENCES_STORAGE_KEY) ?? "{}");
		expect(saved).not.toHaveProperty("exportBackendPreference");
		expect(saved.exportQuality).toBe("high");
	});

	it("loads preferences and looks that still carry the removed zoom transition keys", () => {
		const removedZoomKeys = {
			zoomInOverlapMs: 900,
			connectedZoomGapMs: 1200,
			connectedZoomDurationMs: 900,
			zoomInEasing: "smooth",
			zoomOutEasing: "snappy",
			connectedZoomEasing: "linear",
		};
		const localStorage = createStorageMock({
			[EDITOR_PREFERENCES_STORAGE_KEY]: JSON.stringify({
				zoomInDurationMs: 300,
				...removedZoomKeys,
			}),
			[EDITOR_PRESETS_STORAGE_KEY]: JSON.stringify([
				{
					id: "old",
					name: "Old look",
					createdAt: "2026-01-01",
					updatedAt: "2026-01-01",
					snapshot: { ...removedZoomKeys, wallpaper: "#202020" },
				},
			]),
		});
		vi.stubGlobal("localStorage", localStorage);

		expect(loadEditorPreferences()).toEqual({
			...DEFAULT_EDITOR_PREFERENCES,
			zoomInDurationMs: 300,
		});
		const [preset] = loadEditorPresets();
		expect(preset.snapshot.wallpaper).toBe("#202020");

		saveEditorPreferences({ showCursor: false });
		const saved = JSON.parse(localStorage.getItem(EDITOR_PREFERENCES_STORAGE_KEY) ?? "{}");
		for (const key of Object.keys(removedZoomKeys)) {
			expect(saved).not.toHaveProperty(key);
			expect(preset.snapshot).not.toHaveProperty(key);
		}
	});

	it("bakes in the stronger split motion blur defaults", () => {
		expect(DEFAULT_EDITOR_PREFERENCES.zoomMotionBlurTuning).toMatchObject({
			panVelocityThreshold: 0,
			zoomVelocityThreshold: 0,
			maxDirectionalBlurPx: 41.8,
			maxRadialBlurStrength: 1,
		});
	});

	it("ignores legacy persisted dev-only motion blur overrides", () => {
		vi.stubGlobal(
			"localStorage",
			createStorageMock({
				[EDITOR_PREFERENCES_STORAGE_KEY]: JSON.stringify({
					zoomMotionBlurTuning: {
						panVelocityThreshold: 40,
						zoomVelocityThreshold: 0.2,
						maxDirectionalBlurPx: 96,
						maxRadialBlurStrength: 1.5,
						panResponsePerSecond: 22,
						zoomResponsePerSecond: 18,
						zoomSafeZoneRadiusPx: 40,
					},
				}),
			}),
		);

		const loaded = loadEditorPreferences();

		expect(loaded.zoomMotionBlurTuning).toEqual(
			DEFAULT_EDITOR_PREFERENCES.zoomMotionBlurTuning,
		);
	});

	it("does not save dev-only split blur tuning overrides to editor preferences", () => {
		const localStorage = createStorageMock();
		vi.stubGlobal("localStorage", localStorage);

		saveEditorPreferences({
			zoomMotionBlurTuning: {
				...DEFAULT_EDITOR_PREFERENCES.zoomMotionBlurTuning,
				maxDirectionalBlurPx: 96,
				maxRadialBlurStrength: 1.5,
			},
		});

		const stored = JSON.parse(
			localStorage.getItem(EDITOR_PREFERENCES_STORAGE_KEY) ?? "{}",
		) as Record<string, unknown>;

		expect(stored).not.toHaveProperty("zoomMotionBlurTuning");
	});

	it("saves the scene's preference fields and drops the project-only ones", () => {
		const localStorage = createStorageMock();
		vi.stubGlobal("localStorage", localStorage);
		const scene = normalizeSceneSettings({
			wallpaper: "#0A0A0A",
			cursorClickBounceDuration: 120,
			zoomEngine: "timeline",
			zoomClassicMode: true,
			cropRegion: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
			keystrokeOverlay: { enabled: true },
		});

		saveEditorPreferences({ ...sceneSettingsToProjectFields(scene), aspectRatio: "1:1" });

		const stored = JSON.parse(
			localStorage.getItem(EDITOR_PREFERENCES_STORAGE_KEY) ?? "{}",
		) as Record<string, unknown>;
		expect(stored).toMatchObject({
			wallpaper: "#0A0A0A",
			cursorClickBounceDuration: 120,
			aspectRatio: "1:1",
		});
		for (const key of [
			"zoomEngine",
			"zoomClassicMode",
			"zoomSmoothness",
			"cropRegion",
			"keystrokeOverlay",
			"zoomMotionBlurTuning",
		])
			expect(stored).not.toHaveProperty(key);
	});

	it("loads stored editor control preferences", () => {
		vi.stubGlobal(
			"localStorage",
			createStorageMock({
				[EDITOR_PREFERENCES_STORAGE_KEY]: JSON.stringify({
					wallpaper: "#123456",
					backgroundBlur: 3.5,
					showCursor: false,
					cropRegion: { x: 0.1, y: 0.2, width: 0.7, height: 0.6 },
					aspectRatio: "native",
					exportFormat: "gif",
					gifFrameRate: 30,
					gifLoop: false,
					customAspectWidth: "21",
					customAspectHeight: "9",
					customWallpapers: ["data:image/jpeg;base64,abc"],
				}),
			}),
		);

		expect(loadEditorPreferences()).toEqual({
			...DEFAULT_EDITOR_PREFERENCES,
			wallpaper: "#123456",
			backgroundBlur: 3.5,
			showCursor: false,
			aspectRatio: "native",
			customAspectWidth: "21",
			customAspectHeight: "9",
			customWallpapers: ["data:image/jpeg;base64,abc"],
		});
	});

	it("migrates a legacy GIF export format preference to MP4 and drops GIF options", () => {
		vi.stubGlobal(
			"localStorage",
			createStorageMock({
				[EDITOR_PREFERENCES_STORAGE_KEY]: JSON.stringify({
					exportFormat: "gif",
					gifFrameRate: 30,
					gifLoop: false,
					gifSizePreset: "large",
					exportQuality: "high",
				}),
			}),
		);

		const preferences = loadEditorPreferences();
		expect(preferences.exportFormat).toBe("mp4");
		expect(preferences.exportQuality).toBe("high");
		expect(preferences).not.toHaveProperty("gifFrameRate");
		expect(preferences).not.toHaveProperty("gifLoop");
		expect(preferences).not.toHaveProperty("gifSizePreset");
	});

	it("preserves a stored wallpaper choice on startup", () => {
		vi.stubGlobal(
			"localStorage",
			createStorageMock({
				[EDITOR_PREFERENCES_STORAGE_KEY]: JSON.stringify({
					wallpaper: "/wallpapers/wallpaper1.jpg",
				}),
			}),
		);

		expect(loadEditorPreferences().wallpaper).toBe("/wallpapers/wallpaper1.jpg");
	});

	it("preserves the last valid custom aspect inputs while typing", () => {
		const localStorage = createStorageMock({
			[EDITOR_PREFERENCES_STORAGE_KEY]: JSON.stringify({
				aspectRatio: "16:9",
				customAspectWidth: "21",
				customAspectHeight: "9",
			}),
		});
		vi.stubGlobal("localStorage", localStorage);

		saveEditorPreferences({ customAspectWidth: "", customAspectHeight: "abc" });

		expect(loadEditorPreferences()).toEqual({
			...DEFAULT_EDITOR_PREFERENCES,
			aspectRatio: "16:9",
			customAspectWidth: "21",
			customAspectHeight: "9",
		});
	});

	it("preserves custom Whisper paths from stored preferences", () => {
		vi.stubGlobal(
			"localStorage",
			createStorageMock({
				[EDITOR_PREFERENCES_STORAGE_KEY]: JSON.stringify({
					whisperExecutablePath: "/usr/local/bin/whisper-cli",
					whisperModelPath: "/Users/test/models/ggml-base.bin",
				}),
			}),
		);

		expect(loadEditorPreferences()).toMatchObject({
			whisperExecutablePath: "/usr/local/bin/whisper-cli",
			whisperModelPath: "/Users/test/models/ggml-base.bin",
		});
	});

	it("saves all editor controls with normalization", () => {
		const localStorage = createStorageMock();
		vi.stubGlobal("localStorage", localStorage);

		saveEditorPreferences({
			wallpaper: "linear-gradient(to right, #000000, #ffffff)",
			shadowIntensity: 0.4,
			backgroundBlur: 1.5,
			zoomMotionBlur: 0.75,
			connectZooms: false,
			zoomInDurationMs: DEFAULT_EDITOR_PREFERENCES.zoomInDurationMs,
			zoomOutDurationMs: DEFAULT_EDITOR_PREFERENCES.zoomOutDurationMs,
			showCursor: false,
			loopCursor: true,
			cursorStyle: "figma",
			cursorSize: 3,
			cursorSmoothing: 1.25,
			cursorMotionBlur: 0.5,
			cursorClickBounce: 2.25,
			cursorClickBounceDuration: 350,
			cursorSway: 1.5,
			borderRadius: 18,
			padding: { top: 30, right: 30, bottom: 30, left: 30, linked: true },
			aspectRatio: "4:5",
			exportEncodingMode: "quality",
			exportQuality: "source",
			mp4FrameRate: DEFAULT_EDITOR_PREFERENCES.mp4FrameRate,
			exportFormat: "mp4",
			customAspectWidth: "4",
			customAspectHeight: "5",
			customWallpapers: ["data:image/jpeg;base64,abc", "data:image/jpeg;base64,abc"],
			autoApplyFreshRecordingAutoZooms: false,
		});

		expect(loadEditorPreferences()).toMatchObject({
			wallpaper: "linear-gradient(to right, #000000, #ffffff)",
			shadowIntensity: 0.4,
			backgroundBlur: 1.5,
			zoomMotionBlur: 0.75,
			connectZooms: false,
			showCursor: false,
			loopCursor: true,
			cursorStyle: "figma",
			cursorSize: 3,
			cursorSmoothing: 1.25,
			cursorMotionBlur: 0.5,
			cursorClickBounce: 2.25,
			cursorClickBounceDuration: 350,
			cursorSway: 1.5,
			borderRadius: 18,
			padding: { top: 30, right: 30, bottom: 30, left: 30, linked: true },
			aspectRatio: "4:5",
			exportEncodingMode: "quality",
			exportFormat: "mp4",
			customAspectWidth: "4",
			customAspectHeight: "5",
			customWallpapers: ["data:image/jpeg;base64,abc"],
			autoApplyFreshRecordingAutoZooms: false,
		});
	});

	it("saves custom Whisper paths", () => {
		const localStorage = createStorageMock();
		vi.stubGlobal("localStorage", localStorage);

		saveEditorPreferences({
			whisperExecutablePath: "/opt/homebrew/bin/whisper-cli",
			whisperModelPath: "/Users/test/models/ggml-small.bin",
		});

		expect(loadEditorPreferences()).toMatchObject({
			whisperExecutablePath: "/opt/homebrew/bin/whisper-cli",
			whisperModelPath: "/Users/test/models/ggml-small.bin",
		});
	});

	it("loads editor preferences from Electron app settings when available", () => {
		stubElectronSettings({
			[EDITOR_PREFERENCES_STORAGE_KEY]: {
				wallpaper: "#0f172a",
				showCursor: false,
				customAspectWidth: "3",
				customAspectHeight: "2",
			},
		});

		expect(loadEditorPreferences()).toMatchObject({
			wallpaper: "#0f172a",
			showCursor: false,
			customAspectWidth: "3",
			customAspectHeight: "2",
		});
	});

	it("saves editor presets and reports success", () => {
		const localStorage = createStorageMock();
		vi.stubGlobal("localStorage", localStorage);

		expect(
			saveEditorPresets([
				{
					id: "preset-1",
					name: " Demo Preset ",
					createdAt: "2026-05-01T00:00:00.000Z",
					updatedAt: "2026-05-01T00:00:00.000Z",
					snapshot: {
						...DEFAULT_EDITOR_PREFERENCES,
						cropRegion: DEFAULT_CROP_REGION,
						autoCaptionSettings: DEFAULT_AUTO_CAPTION_SETTINGS,
					},
				},
			]),
		).toBe(true);

		expect(localStorage.getItem(EDITOR_PRESETS_STORAGE_KEY)).not.toBeNull();
		expect(loadEditorPresets()).toMatchObject([
			{
				id: "preset-1",
				name: "Demo Preset",
			},
		]);
	});

	it("saves editor presets to Electron app settings when available", () => {
		const settingsStore = stubElectronSettings();

		expect(
			saveEditorPresets([
				{
					id: "preset-1",
					name: "Demo Preset",
					createdAt: "2026-05-01T00:00:00.000Z",
					updatedAt: "2026-05-02T00:00:00.000Z",
					snapshot: {
						...DEFAULT_EDITOR_PREFERENCES,
						cropRegion: DEFAULT_CROP_REGION,
						autoCaptionSettings: DEFAULT_AUTO_CAPTION_SETTINGS,
					},
				},
			]),
		).toBe(true);

		expect(settingsStore.get(EDITOR_PRESETS_STORAGE_KEY)).toMatchObject([
			{
				id: "preset-1",
				name: "Demo Preset",
			},
		]);
	});

	it("does not let localStorage failures mask Electron preset persistence", () => {
		const settingsStore = stubElectronSettings();
		const localStorage = createStorageMock();
		localStorage.setItem = () => {
			throw new Error("localStorage unavailable");
		};
		vi.stubGlobal("localStorage", localStorage);

		expect(
			saveEditorPresets([
				{
					id: "preset-1",
					name: "Demo Preset",
					createdAt: "2026-05-01T00:00:00.000Z",
					updatedAt: "2026-05-02T00:00:00.000Z",
					snapshot: {
						...DEFAULT_EDITOR_PREFERENCES,
						cropRegion: DEFAULT_CROP_REGION,
						autoCaptionSettings: DEFAULT_AUTO_CAPTION_SETTINGS,
					},
				},
			]),
		).toBe(true);

		expect(settingsStore.get(EDITOR_PRESETS_STORAGE_KEY)).toMatchObject([
			{
				id: "preset-1",
				name: "Demo Preset",
			},
		]);
	});

	it("preserves crop region in editor preset snapshots", () => {
		const localStorage = createStorageMock();
		vi.stubGlobal("localStorage", localStorage);

		expect(
			saveEditorPresets([
				{
					id: "preset-1",
					name: "Cropped Demo",
					createdAt: "2026-05-01T00:00:00.000Z",
					updatedAt: "2026-05-01T00:00:00.000Z",
					snapshot: {
						...DEFAULT_EDITOR_PREFERENCES,
						cropRegion: { x: 0.08, y: 0.12, width: 0.8, height: 0.7 },
						autoCaptionSettings: DEFAULT_AUTO_CAPTION_SETTINGS,
					},
				},
			]),
		).toBe(true);

		expect(loadEditorPresets()[0]?.snapshot.cropRegion).toEqual({
			x: 0.08,
			y: 0.12,
			width: 0.8,
			height: 0.7,
		});
	});

	it("returns false when preset persistence fails", () => {
		const localStorage = createStorageMock();
		localStorage.setItem = () => {
			throw new Error("quota exceeded");
		};
		vi.stubGlobal("localStorage", localStorage);

		expect(saveEditorPresets([])).toBe(false);
	});
});

describe("source-specific webcam metadata", () => {
	it("does not copy imported source ranges into a reusable style preset", () => {
		vi.stubGlobal("localStorage", createStorageMock());
		saveEditorPresets([
			{
				id: "webcam",
				name: "Webcam",
				createdAt: "2026-09-20T00:00:00Z",
				updatedAt: "2026-09-20T00:00:00Z",
				snapshot: {
					...DEFAULT_EDITOR_PREFERENCES,
					cropRegion: DEFAULT_CROP_REGION,
					autoCaptionSettings: DEFAULT_AUTO_CAPTION_SETTINGS,
					webcam: {
						...DEFAULT_EDITOR_PREFERENCES.webcam,
						sourcePath: "/imported-webcam.mp4",
						visibleRanges: [{ startMs: 1000, endMs: 2000 }],
					},
				} as never,
			},
		]);
		expect(loadEditorPresets()[0].snapshot.webcam).not.toHaveProperty("visibleRanges");
		expect(loadEditorPresets()[0].snapshot.webcam).not.toHaveProperty("sourcePath");
	});
});

describe("user preferences stay independent from projects and presets", () => {
	afterEach(() => vi.unstubAllGlobals());
	it("persists export settings across reloads", () => {
		vi.stubGlobal("localStorage", createStorageMock());
		saveEditorPreferences({
			exportQuality: "high",
			mp4FrameRate: 60,
			includeCaptionSidecar: true,
		});
		expect(loadEditorPreferences()).toMatchObject({
			exportQuality: "high",
			mp4FrameRate: 60,
			includeCaptionSidecar: true,
		});
		saveEditorPreferences({ wallpaper: "#123456" });
		expect(loadEditorPreferences()).toMatchObject({ exportQuality: "high", mp4FrameRate: 60 });
	});
	it("remembers the Remove silences options across reloads", () => {
		vi.stubGlobal("localStorage", createStorageMock());
		// Preferences saved before the options were remembered: today's defaults.
		saveEditorPreferences({ wallpaper: "#123456" });
		expect(loadEditorPreferences().silenceRemoval).toEqual({
			removeSilences: true,
			removeFillers: true,
			minSilenceMs: 1000,
			thresholdDb: -30,
		});
		const options = {
			removeSilences: false,
			removeFillers: false,
			minSilenceMs: 2000,
			thresholdDb: -45,
		};
		saveEditorPreferences({ silenceRemoval: options });
		expect(loadEditorPreferences().silenceRemoval).toEqual(options);
		// Other saves (export settings, the look) keep them.
		saveEditorPreferences({ exportQuality: "high", wallpaper: "#654321" });
		expect(loadEditorPreferences().silenceRemoval).toEqual(options);
	});
	it("resets Remove silences options that are missing or out of range", () => {
		expect(
			normalizeEditorPreferences({
				silenceRemoval: { removeSilences: "no", minSilenceMs: 750, thresholdDb: -90 },
			}).silenceRemoval,
		).toEqual({
			removeSilences: true,
			removeFillers: true,
			minSilenceMs: 1000,
			thresholdDb: -60,
		});
		expect(
			normalizeEditorPreferences({ silenceRemoval: { thresholdDb: -12.4 } }).silenceRemoval
				.thresholdDb,
		).toBe(-20);
		expect(
			normalizeEditorPreferences({ silenceRemoval: "bad" }).silenceRemoval.thresholdDb,
		).toBe(-30);
	});
	it("drops export settings and machine paths from legacy presets", () => {
		vi.stubGlobal("localStorage", createStorageMock());
		const snapshot = {
			...DEFAULT_EDITOR_PREFERENCES,
			cropRegion: DEFAULT_CROP_REGION,
			autoCaptionSettings: DEFAULT_AUTO_CAPTION_SETTINGS,
			whisperModelPath: "/machine/model.bin",
		};
		saveEditorPresets([
			{
				id: "legacy",
				name: "Legacy",
				createdAt: "2026-01-01",
				updatedAt: "2026-01-01",
				snapshot,
			},
		]);
		const loaded = loadEditorPresets()[0].snapshot;
		expect(loaded.wallpaper).toBe(snapshot.wallpaper);
		for (const key of [
			"exportQuality",
			"mp4FrameRate",
			"publishDestination",
			"whisperExecutablePath",
			"whisperModelPath",
		])
			expect(loaded).not.toHaveProperty(key);
	});
});

describe("saved look snapshots", () => {
	const scene = normalizeSceneSettings({
		zoomEngine: "timeline",
		zoomClassicMode: true,
		wallpaper: "#202020",
		cursorClickBounceDuration: 150,
		cropRegion: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
		keystrokeOverlay: { enabled: true },
		webcam: { enabled: true, sourcePath: "/cam.mov", size: 20, visibleRanges: [] },
	});

	it("captures the look without the webcam footage or the project's camera engine", () => {
		const snapshot = createEditorPresetSnapshot(scene, "1:1", DEFAULT_AUTO_CAPTION_SETTINGS);
		expect(snapshot).toMatchObject({
			wallpaper: "#202020",
			cursorClickBounceDuration: 150,
			cropRegion: scene.crop,
			aspectRatio: "1:1",
			borderRadiusUnit: "percent",
		});
		expect(snapshot.webcam).not.toHaveProperty("sourcePath");
		expect(snapshot.webcam).not.toHaveProperty("visibleRanges");
		expect(snapshot).not.toHaveProperty("zoomEngine");
		expect(snapshot).not.toHaveProperty("keystrokeOverlay");
	});

	it("applies a look in one step and keeps the footage, engine and keystroke overlay", () => {
		const other = normalizeSceneSettings({ wallpaper: "#FFFFFF", cursorSize: 6 });
		const snapshot = createEditorPresetSnapshot(other, "16:9", DEFAULT_AUTO_CAPTION_SETTINGS);
		const applied = applyEditorPresetSnapshot(scene, snapshot);
		expect(applied.frame.wallpaper).toBe("#FFFFFF");
		expect(applied.cursor.size).toBe(6);
		expect(applied.crop).toEqual(other.crop);
		expect(applied.webcam).toMatchObject({ sourcePath: "/cam.mov", visibleRanges: [] });
		expect(applied.webcam.size).toBe(other.webcam.size);
		expect(applied.camera.engine).toBe("timeline");
		expect(applied.camera.classicMode).toBe(true);
		expect(applied.keystrokeOverlay).toBe(scene.keystrokeOverlay);
	});
});

describe("sceneSettingsFromEditorPreferences", () => {
	it("starts a new editor from the preferences and the new-scene defaults", () => {
		const preferences = normalizeEditorPreferences({
			wallpaper: "#101010",
			cursorClickBounceDuration: 120,
			zoomInDurationMs: 900,
			cameraSpringMassMultiplier: 2,
			padding: 20,
		});
		const settings = sceneSettingsFromEditorPreferences(preferences);
		expect(settings.frame.wallpaper).toBe("#101010");
		expect(settings.frame.padding).toBe(preferences.padding);
		expect(settings.cursor.clickBounceDuration).toBe(120);
		expect(settings.camera.zoomInDurationMs).toBe(900);
		expect(settings.camera.springMassMultiplier).toBe(2);
		expect(settings.webcam).toBe(preferences.webcam);
		// Not kept in preferences: a new scene's values.
		expect(settings.camera.engine).toBe("timeline");
		expect(settings.camera.classicMode).toBe(false);
		expect(settings.crop).toEqual(DEFAULT_CROP_REGION);
		expect(settings.keystrokeOverlay).toEqual(DEFAULT_KEYSTROKE_OVERLAY);
	});

	it("matches the defaults for default preferences", () => {
		expect(sceneSettingsFromEditorPreferences(DEFAULT_EDITOR_PREFERENCES)).toEqual(
			DEFAULT_SCENE_SETTINGS,
		);
	});
});
