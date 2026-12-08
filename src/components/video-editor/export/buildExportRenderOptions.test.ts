import { describe, expect, it, vi } from "vitest";
import { DEFAULT_AUTO_CAPTION_SETTINGS } from "@/lib/scene/model/captions";
import { sceneSettingsToProjectFields } from "@/lib/scene/sceneProjectFields";
import { normalizeSceneSettings } from "@/lib/scene/sceneSettings";
import { buildExportRenderOptions } from "./buildExportRenderOptions";

/** Every scene field away from its default, so a dropped field would show up. */
const SETTINGS = normalizeSceneSettings({
	wallpaper: "#123456",
	shadowIntensity: 0.45,
	frameShadow: { size: 1.4, opacity: 0.8, blur: 1.2 },
	frameBorder: { enabled: true, width: 3, color: "#336699", opacity: 0.6 },
	keystrokeOverlay: { enabled: true, size: 62 },
	deviceFrame: { style: "browser", theme: "light" },
	backgroundBlur: 1.5,
	zoomMotionBlur: 0.5,
	zoomMotionBlurTuning: { maxDirectionalBlurPx: 20 },
	connectZooms: false,
	zoomInDurationMs: 640,
	zoomOutDurationMs: 720,
	showCursor: true,
	loopCursor: true,
	cursorStyle: "macos",
	cursorSize: 2.2,
	cursorSmoothing: 0.5,
	cursorSpringStiffnessMultiplier: 1.1,
	cursorSpringDampingMultiplier: 0.9,
	cursorSpringMassMultiplier: 1.2,
	cameraSpringStiffnessMultiplier: 1.3,
	cameraSpringDampingMultiplier: 1.05,
	cameraSpringMassMultiplier: 0.95,
	zoomClassicMode: true,
	zoomEngine: "timeline",
	cursorMotionBlur: 0.8,
	cursorClickEffect: "ripple",
	cursorClickEffectColor: "#FF8800",
	cursorClickEffectScale: 1.4,
	cursorClickEffectOpacity: 0.7,
	cursorClickEffectDurationMs: 450,
	cursorClickBounce: 1.5,
	cursorClickBounceDuration: 280,
	cursorSway: 0.6,
	cursorPressShrink: true,
	cursorHideWhenIdle: true,
	cursorHideWhenIdleDelayMs: 3000,
	cursorFreezeAtEndSeconds: 1.5,
	borderRadius: 12,
	padding: { top: 12, bottom: 18, left: 9, right: 9, linked: false },
	cropRegion: { x: 0.05, y: 0.1, width: 0.9, height: 0.8 },
	colorGrade: { preset: "custom", intensity: 0.8, exposure: 0.1 },
	webcam: { enabled: true, sourcePath: "/cam.mov", size: 30, margin: 18 },
});

function build(overrides: { effectiveShowCursor?: boolean; effectiveShadowIntensity?: number }) {
	return buildExportRenderOptions({
		settings: SETTINGS,
		webcamVideoUrl: "http://127.0.0.1:1234/video?path=cam",
		timeline: {
			clipRegions: [],
			trimRegions: [],
			zoomRegions: [],
			annotationRegions: [],
			audioRegions: [],
			autoCaptions: [],
			autoCaptionSettings: DEFAULT_AUTO_CAPTION_SETTINGS,
			speedRegions: [],
			cursorTelemetry: [],
			keystrokeOverlay: null,
		},
		effectiveShowCursor: overrides.effectiveShowCursor ?? SETTINGS.cursor.show,
		previewWidth: 1280,
		previewHeight: 720,
		effectiveShadowIntensity:
			overrides.effectiveShadowIntensity ?? SETTINGS.frame.shadowIntensity,
		onProgress: vi.fn(),
	});
}

describe("buildExportRenderOptions", () => {
	it("forwards the editor's scene settings to the exporter unchanged", () => {
		expect(build({}).settings).toBe(SETTINGS);
	});

	it("forwards every scene field and overrides only cursor visibility and shadow", () => {
		const { settings } = build({ effectiveShowCursor: false, effectiveShadowIntensity: 0.9 });
		const expected = sceneSettingsToProjectFields(SETTINGS);
		const exported = sceneSettingsToProjectFields(settings);
		for (const key of Object.keys(expected) as Array<keyof typeof expected>) {
			if (key === "showCursor") expect(exported[key]).toBe(false);
			else if (key === "shadowIntensity") expect(exported[key]).toBe(0.9);
			else expect(exported[key], key).toEqual(expected[key]);
		}
		// Untouched groups keep their identity.
		expect(settings.camera).toBe(SETTINGS.camera);
		expect(settings.webcam).toBe(SETTINGS.webcam);
	});

	it("loads the webcam from the URL the preview shows", () => {
		expect(build({}).webcamUrl).toBe("http://127.0.0.1:1234/video?path=cam");
	});
});
