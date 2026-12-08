import { describe, expect, it } from "vitest";
import { areDeepEqual } from "@/lib/deepEqual";
import { normalizeProjectEditor } from "@/lib/project/projectPersistence";
import { DEFAULT_PADDING } from "@/lib/scene/model/framing";
import { DEFAULT_ZOOM_MOTION_BLUR_TUNING } from "@/lib/scene/model/zoom";
import { DEFAULT_WALLPAPER_PATH } from "@/lib/wallpapers";
import {
	type SceneProjectFields,
	sceneSettingsFromProjectFields,
	sceneSettingsToProjectFields,
} from "./sceneProjectFields";
import {
	DEFAULT_SCENE_SETTINGS,
	getZoomTimelineSettings,
	normalizeSceneSettings,
	withCursorVisibility,
} from "./sceneSettings";

/** Zoom transition keys that were saved but never read; old files still carry them. */
const REMOVED_ZOOM_SETTINGS = {
	zoomInOverlapMs: 900,
	connectedZoomGapMs: 1200,
	connectedZoomDurationMs: 900,
	zoomInEasing: "smooth",
	zoomOutEasing: "snappy",
	connectedZoomEasing: "linear",
};

/** Inputs that exercise legacy keys, clamps, wrong types and NaN. */
const TRICKY_INPUTS: Record<string, unknown> = {
	empty: {},
	notAnObject: "project",
	legacyBlurFlags: { showBlur: true, motionBlurEnabled: true },
	legacyBlurFlagsOverridden: {
		showBlur: true,
		motionBlurEnabled: true,
		backgroundBlur: 20,
		zoomMotionBlur: -1,
	},
	outOfRange: {
		zoomInDurationMs: 10,
		zoomOutDurationMs: 99999,
		cursorSize: 50,
		cursorSmoothing: -1,
		cursorSpringStiffnessMultiplier: 10,
		cursorSpringDampingMultiplier: 0,
		cursorSpringMassMultiplier: 3.5,
		cameraSpringStiffnessMultiplier: 0.1,
		cameraSpringDampingMultiplier: 4,
		cameraSpringMassMultiplier: 2,
		cursorMotionBlur: 3,
		cursorClickEffectScale: 0.1,
		cursorClickEffectOpacity: 2,
		cursorClickEffectDurationMs: 50,
		cursorClickBounce: 9,
		cursorClickBounceDuration: 1000,
		cursorSway: -2,
		cursorHideWhenIdleDelayMs: 1,
		cursorFreezeAtEndSeconds: 999,
		borderRadius: 70,
		zoomMotionBlurTuning: {
			panVelocityThreshold: 999,
			zoomVelocityThreshold: -1,
			maxDirectionalBlurPx: 200,
			maxRadialBlurStrength: "x",
			panResponsePerSecond: 0,
			zoomResponsePerSecond: 31,
			zoomSafeZoneRadiusPx: Number.NaN,
		},
	},
	wrongTypes: {
		wallpaper: 3,
		shadowIntensity: "0.5",
		connectZooms: "yes",
		showCursor: 0,
		loopCursor: 1,
		cursorStyle: "   ",
		cursorClickEffect: "burst",
		cursorClickEffectColor: "#abc",
		zoomClassicMode: "true",
		zoomEngine: "fancy",
		cursorPressShrink: "no",
		cursorHideWhenIdle: null,
		padding: "wide",
		cropRegion: 7,
		webcam: "on",
		keystrokeOverlay: [],
	},
	nanValues: {
		shadowIntensity: Number.NaN,
		backgroundBlur: Number.NaN,
		zoomMotionBlur: Number.POSITIVE_INFINITY,
		cursorSize: Number.NaN,
		borderRadius: Number.NEGATIVE_INFINITY,
		padding: Number.NaN,
	},
	legacyCursorAndWebcam: {
		cursorStyle: "mono",
		zoomEngine: "timeline",
		zoomSmoothness: 0.9,
		webcam: {
			corner: "top-left",
			size: 120,
			cornerRadius: 24,
			zoomScaleEffect: 0.4,
			timeOffsetMs: 12.6,
			visibleRanges: [
				{ startMs: 0, endMs: 500 },
				{ startMs: -1, endMs: 10 },
				{ startMs: 30, endMs: 20 },
				null,
			],
		},
	},
	webcamExplicit: {
		webcam: {
			enabled: true,
			sourcePath: "/tmp/cam.mp4",
			mirror: false,
			positionPreset: "center",
			corner: "bottom-left",
			positionX: 2,
			positionY: -1,
			size: 30,
			width: 5,
			height: 50,
			reactToZoom: false,
			roundness: 150,
			shadow: 0.5,
			margin: 200,
			cropRegion: { x: 0.1, y: 0.2, width: 0.5, height: 0.5 },
		},
	},
	paddingUnlinked: {
		padding: { top: 400, bottom: 10, left: 120, right: "x", linked: false },
		cropRegion: { x: 0.8, y: -1, width: 0.5, height: 0.001 },
	},
	paddingLinked: { padding: { top: 30, bottom: 1, left: 2, right: 3 } },
	paddingNumber: { padding: 150 },
	fullyCustom: {
		wallpaper: "#123456",
		shadowIntensity: 0.4,
		frameShadow: { size: 1.5, opacity: 0.5, blur: 1 },
		frameBorder: { enabled: true, width: 4, color: "#336699", opacity: 0.5 },
		deviceFrame: { style: "macOS", theme: "light" },
		colorGrade: { preset: "warm", intensity: 0.5 },
		keystrokeOverlay: { enabled: true, size: 70 },
		zoomInDurationMs: 800,
		zoomClassicMode: true,
		cursorClickEffect: "ripple",
	},
	/** Zoom keys older projects and preferences still carry; nothing reads them any more. */
	removedZoomSettings: REMOVED_ZOOM_SETTINGS,
};

function pickSceneFields(editor: Record<string, unknown>, keys: string[]) {
	return Object.fromEntries(keys.map((key) => [key, editor[key]]));
}

describe("normalizeSceneSettings", () => {
	it.each(
		Object.entries(TRICKY_INPUTS),
	)("reads the same scene values as the project normaliser (%s)", (_name, raw) => {
		const fields = sceneSettingsToProjectFields(normalizeSceneSettings(raw));
		const project = normalizeProjectEditor(
			(raw && typeof raw === "object" ? raw : {}) as Parameters<
				typeof normalizeProjectEditor
			>[0],
		) as unknown as Record<string, unknown>;
		expect(fields).toEqual(pickSceneFields(project, Object.keys(fields)));
	});

	it("ignores the removed zoom transition keys and never writes them back", () => {
		const settings = normalizeSceneSettings({
			zoomInDurationMs: 300,
			...REMOVED_ZOOM_SETTINGS,
		});
		expect(settings).toEqual(normalizeSceneSettings({ zoomInDurationMs: 300 }));
		const fields = sceneSettingsToProjectFields(settings);
		for (const key of Object.keys(REMOVED_ZOOM_SETTINGS)) {
			expect(fields).not.toHaveProperty(key);
		}
	});

	it("maps the legacy blur switches", () => {
		const legacy = normalizeSceneSettings({ showBlur: true, motionBlurEnabled: true });
		expect(legacy.frame.backgroundBlur).toBe(2);
		expect(legacy.zoomMotionBlur.amount).toBe(0.35);
		const none = normalizeSceneSettings({});
		expect(none.frame.backgroundBlur).toBe(0);
		expect(
			normalizeSceneSettings({ showBlur: true, backgroundBlur: 20 }).frame.backgroundBlur,
		).toBe(8);
	});

	it("keeps the old fallbacks and clamps of the motion fields", () => {
		const empty = normalizeSceneSettings({});
		// Missing durations use the Focused preset.
		expect(empty.camera.zoomInDurationMs).toBe(200);
		expect(empty.camera.zoomOutDurationMs).toBe(200);
		expect(empty.camera.springStiffnessMultiplier).toBe(1);
		expect(empty.camera.springDampingMultiplier).toBe(1.13);
		expect(empty.camera.springMassMultiplier).toBe(1.12);
		expect(normalizeSceneSettings({ cursorClickBounceDuration: 1000 }).cursor).toMatchObject({
			clickBounceDuration: 500,
		});
		expect(normalizeSceneSettings({ cursorClickBounceDuration: 10 }).cursor).toMatchObject({
			clickBounceDuration: 60,
		});
	});

	it("never reads a stored zoom smoothness", () => {
		expect(normalizeSceneSettings({ zoomSmoothness: 0.9 }).camera.smoothness).toBe(0.5);
	});

	it("gives projects without a zoom engine the legacy camera, new scenes the timeline one", () => {
		expect(normalizeSceneSettings({}).camera.engine).toBe("legacy");
		expect(normalizeSceneSettings({ zoomEngine: "timeline" }).camera.engine).toBe("timeline");
		expect(DEFAULT_SCENE_SETTINGS.camera.engine).toBe("timeline");
		expect({
			...DEFAULT_SCENE_SETTINGS,
			camera: { ...DEFAULT_SCENE_SETTINGS.camera, engine: "legacy" },
		}).toEqual(normalizeSceneSettings({}));
	});

	it("renames legacy cursor and webcam values", () => {
		const settings = normalizeSceneSettings(TRICKY_INPUTS.legacyCursorAndWebcam);
		expect(settings.cursor.style).toBe("tahoe-inverted");
		expect(normalizeSceneSettings({ cursorClickEffect: "burst" }).cursor.clickEffect).toBe(
			"echo",
		);
		expect(settings.webcam).toMatchObject({
			positionPreset: "top-left",
			corner: "top-left",
			size: 100,
			width: 100,
			height: 100,
			reactToZoom: true,
			timeOffsetMs: 13,
			visibleRanges: [{ startMs: 0, endMs: 500 }],
		});
		expect(settings.webcam.roundness).toBeGreaterThan(0);
		expect(settings.webcam.roundness).toBeLessThan(100);
	});

	it("keeps any stored shadow number and reads anything else as the default", () => {
		expect(normalizeSceneSettings({ shadowIntensity: 2 }).frame.shadowIntensity).toBe(2);
		expect(normalizeSceneSettings({ shadowIntensity: "1" }).frame.shadowIntensity).toBe(0.67);
		expect(normalizeSceneSettings({ shadowIntensity: Number.NaN }).frame.shadowIntensity).toBe(
			Number.NaN,
		);
	});

	it("reads padding as linked, unlinked or a single number", () => {
		expect(normalizeSceneSettings({ padding: 150 }).frame.padding).toEqual({
			top: 100,
			bottom: 100,
			left: 100,
			right: 100,
			linked: true,
		});
		expect(normalizeSceneSettings({ padding: { top: 30, left: 2 } }).frame.padding).toEqual({
			top: 30,
			bottom: 30,
			left: 30,
			right: 30,
			linked: true,
		});
		expect(normalizeSceneSettings({ padding: "wide" }).frame.padding).toEqual(DEFAULT_PADDING);
	});

	it("repairs the crop so it stays inside the frame", () => {
		const crop = normalizeSceneSettings({
			cropRegion: { x: 0.8, y: -1, width: 0.5, height: 0.001 },
		}).crop;
		expect(crop).toMatchObject({ x: 0.8, y: 0, height: 0.01 });
		expect(crop.width).toBeCloseTo(0.2, 12);
	});

	it("reads defaults for anything that is not an object", () => {
		expect(normalizeSceneSettings(null)).toEqual(normalizeSceneSettings({}));
		expect(normalizeSceneSettings("x").frame.wallpaper).toBe(DEFAULT_WALLPAPER_PATH);
		expect(normalizeSceneSettings(undefined).zoomMotionBlur.tuning).toEqual(
			DEFAULT_ZOOM_MOTION_BLUR_TUNING,
		);
	});
});

describe("sceneSettingsToProjectFields", () => {
	it("writes every on-disk scene key, in project-file order", () => {
		const fields = sceneSettingsToProjectFields(DEFAULT_SCENE_SETTINGS);
		const expectedKeys: Array<keyof SceneProjectFields> = [
			"wallpaper",
			"shadowIntensity",
			"frameShadow",
			"frameBorder",
			"keystrokeOverlay",
			"deviceFrame",
			"backgroundBlur",
			"zoomMotionBlur",
			"zoomMotionBlurTuning",
			"connectZooms",
			"zoomInDurationMs",
			"zoomOutDurationMs",
			"showCursor",
			"loopCursor",
			"cursorStyle",
			"cursorSize",
			"cursorSmoothing",
			"cursorSpringStiffnessMultiplier",
			"cursorSpringDampingMultiplier",
			"cursorSpringMassMultiplier",
			"cameraSpringStiffnessMultiplier",
			"cameraSpringDampingMultiplier",
			"cameraSpringMassMultiplier",
			"zoomSmoothness",
			"zoomClassicMode",
			"zoomEngine",
			"cursorMotionBlur",
			"cursorClickEffect",
			"cursorClickEffectColor",
			"cursorClickEffectScale",
			"cursorClickEffectOpacity",
			"cursorClickEffectDurationMs",
			"cursorClickBounce",
			"cursorClickBounceDuration",
			"cursorSway",
			"cursorPressShrink",
			"cursorHideWhenIdle",
			"cursorHideWhenIdleDelayMs",
			"cursorFreezeAtEndSeconds",
			"borderRadius",
			"padding",
			"cropRegion",
			"colorGrade",
			"webcam",
		];
		expect(Object.keys(fields)).toEqual(expectedKeys);
	});

	it.each(Object.entries(TRICKY_INPUTS))("round-trips normalised settings (%s)", (_name, raw) => {
		const settings = normalizeSceneSettings(raw);
		expect(normalizeSceneSettings(sceneSettingsToProjectFields(settings))).toEqual(settings);
	});

	it.each(
		Object.entries(TRICKY_INPUTS),
	)("groups the flat fields back without changing them (%s)", (_name, raw) => {
		const settings = normalizeSceneSettings(raw);
		expect(sceneSettingsFromProjectFields(sceneSettingsToProjectFields(settings))).toEqual(
			settings,
		);
	});

	it("maps every group field to its own key", () => {
		const settings = normalizeSceneSettings(TRICKY_INPUTS.fullyCustom);
		const fields = sceneSettingsToProjectFields(settings);
		expect(fields.frameShadow).toBe(settings.frame.shadow);
		expect(fields.frameBorder).toBe(settings.frame.border);
		expect(fields.cropRegion).toBe(settings.crop);
		expect(fields.zoomInDurationMs).toBe(800);
		expect(fields.zoomClassicMode).toBe(true);
		expect(fields.cursorClickEffect).toBe("ripple");
	});
});

describe("getZoomTimelineSettings", () => {
	it("hands the zoom camera every camera field, the crop and the timeline data", () => {
		const settings = normalizeSceneSettings(TRICKY_INPUTS.fullyCustom);
		const zoomRegions = [
			{ id: "zoom-1", startMs: 0, endMs: 1000, depth: 3 as const, focus: { cx: 0, cy: 0 } },
		];
		expect(getZoomTimelineSettings(settings, { zoomRegions })).toEqual({
			zoomEngine: settings.camera.engine,
			zoomRegions,
			cursorTelemetry: undefined,
			clipRegions: undefined,
			cropRegion: settings.crop,
			connectZooms: settings.camera.connectZooms,
			zoomClassicMode: true,
			zoomInDurationMs: 800,
			zoomOutDurationMs: settings.camera.zoomOutDurationMs,
			cameraSpringStiffnessMultiplier: settings.camera.springStiffnessMultiplier,
			cameraSpringDampingMultiplier: settings.camera.springDampingMultiplier,
			cameraSpringMassMultiplier: settings.camera.springMassMultiplier,
		});
	});
});

describe("withCursorVisibility", () => {
	it("returns the same object when the cursor visibility already matches", () => {
		expect(withCursorVisibility(DEFAULT_SCENE_SETTINGS, true)).toBe(DEFAULT_SCENE_SETTINGS);
		const hidden = withCursorVisibility(DEFAULT_SCENE_SETTINGS, false);
		expect(hidden.cursor.show).toBe(false);
		expect(hidden.frame).toBe(DEFAULT_SCENE_SETTINGS.frame);
	});
});

describe("areDeepEqual on scene values", () => {
	it("compares plain data structurally", () => {
		expect(areDeepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
		expect(areDeepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
		expect(areDeepEqual([1], { 0: 1 })).toBe(false);
		expect(areDeepEqual(Number.NaN, Number.NaN)).toBe(true);
		expect(areDeepEqual(null, {})).toBe(false);
	});
});
