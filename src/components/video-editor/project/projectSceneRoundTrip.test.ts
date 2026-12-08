import { describe, expect, it } from "vitest";
import {
	createProjectData,
	type EditorProjectData,
	normalizeLoadedProjectEditor,
} from "@/lib/project/projectPersistence";
import { sceneSettingsFromProjectFields } from "@/lib/scene/sceneProjectFields";
import { DEFAULT_SCENE_SETTINGS } from "@/lib/scene/sceneSettings";
import { sceneSettingsReducer } from "@/lib/scene/sceneSettingsReducer";
import { buildProjectEditorState } from "./useProjectSnapshotModel";

/**
 * A version 2 project as the editor wrote it before scene settings were grouped: every scene
 * field set away from its default, in the old file key order.
 */
const SAVED_PROJECT = {
	version: 2,
	projectId: "3f0c2a9e-5b8d-4c1e-9a77-1d2e3f4a5b6c",
	videoPath: "/Users/me/Movies/Framelo/rec.mp4",
	editor: {
		wallpaper: "/wallpapers/wispysky.jpg",
		shadowIntensity: 0.45,
		frameShadow: {
			size: 1.4,
			opacity: 0.8,
			blur: 1.2,
		},
		frameBorder: {
			enabled: true,
			width: 3,
			color: "#336699",
			opacity: 0.6,
		},
		keystrokeOverlay: {
			enabled: true,
			fontFamily: "",
			size: 62,
			textColor: "#FFFFFF",
			backgroundColor: "#000000",
			backgroundOpacity: 95,
			position: "bottom-center",
			fontWeight: 400,
			fadeDurationMs: 150,
			lingerDurationMs: 800,
			groupingThresholdMs: 500,
			showShortcuts: true,
			showSpecialKeys: true,
			uppercase: false,
		},
		deviceFrame: {
			style: "browser",
			theme: "light",
			url: "example.com",
			title: "framelo.app",
		},
		backgroundBlur: 1.5,
		zoomMotionBlur: 0.5,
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
		zoomSmoothness: 0.5,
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
		padding: {
			top: 12,
			bottom: 18,
			left: 9,
			right: 9,
			linked: false,
		},
		cropRegion: {
			x: 0.05,
			y: 0.1,
			width: 0.9,
			height: 0.8,
		},
		colorGrade: {
			preset: "custom",
			intensity: 0.8,
			exposure: 0.1,
			contrast: 0,
			saturation: 0,
			temperature: 0,
			tint: 0,
			fade: 0,
			splitTone: 0,
			vignette: 0,
			grain: 0,
		},
		webcam: {
			enabled: true,
			sourcePath: "/Users/me/Movies/Framelo/rec-webcam.mov",
			mirror: false,
			cropRegion: {
				x: 0.1,
				y: 0,
				width: 0.8,
				height: 1,
			},
			positionPreset: "top-right",
			positionX: 1,
			positionY: 0,
			corner: "top-right",
			size: 30,
			width: 30,
			height: 34,
			reactToZoom: false,
			roundness: 60,
			shadow: 0.4,
			timeOffsetMs: 40,
			margin: 18,
		},
		zoomRegions: [
			{
				id: "zoom-1",
				startMs: 1200,
				endMs: 3400,
				depth: 3,
				focus: {
					cx: 0.4,
					cy: 0.6,
				},
				mode: "manual",
			},
		],
		trimRegions: [],
		clipRegions: [
			{
				id: "clip-1",
				startMs: 0,
				endMs: 8000,
				sourceStartMs: 0,
				speed: 1,
				muted: false,
				showSourceAudio: false,
			},
		],
		speedRegions: [],
		annotationRegions: [],
		audioRegions: [],
		autoCaptions: [],
		autoCaptionSettings: {
			enabled: false,
			timelineQuickAdd: true,
			language: "auto",
			fontFamily: '"SF Pro Text", "SF Pro Display", "Helvetica Neue", sans-serif',
			fontSize: 30,
			fontWeight: 400,
			bottomOffset: 3,
			verticalPosition: "bottom",
			maxWidth: 62,
			maxRows: 1,
			animationStyle: "fade",
			boxRadius: 17.5,
			textColor: "#FFFFFF",
			inactiveTextColor: "#A3A3A3",
			activeTextColor: "#FFFFFF",
			backgroundColor: "#000000",
			backgroundOpacity: 0.9,
			strokeWidth: 0,
			strokeColor: "#000000",
			textShadow: false,
			uppercase: false,
			highlightMode: "none",
			highlightColor: "#6366F1",
		},
		aspectRatio: "16:9",
		sourceAudioTrackSettingsByClip: {},
		defaultSourceAudioTrackSettings: {},
		micNoiseRemoval: "off",
	},
};

/** Load (as applyLoadedProject does), then save (as the snapshot model and save actions do). */
function loadAndSave(project: typeof SAVED_PROJECT) {
	const editor = normalizeLoadedProjectEditor(structuredClone(project) as EditorProjectData);
	const settings = sceneSettingsReducer(DEFAULT_SCENE_SETTINGS, {
		type: "applySnapshot",
		settings: sceneSettingsFromProjectFields(editor),
	});
	return createProjectData(
		project.videoPath,
		buildProjectEditorState(
			{ settings, aspectRatio: editor.aspectRatio },
			{
				...editor,
				sourceAudioTrackSettingsByClip: editor.sourceAudioTrackSettingsByClip ?? {},
				defaultSourceAudioTrackSettings: editor.defaultSourceAudioTrackSettings ?? {},
			},
		),
		project.projectId,
	);
}

describe("project scene round trip", () => {
	it("writes back the same project file it opened", () => {
		const saved = loadAndSave(SAVED_PROJECT);
		expect(JSON.stringify(saved, null, 2)).toBe(JSON.stringify(SAVED_PROJECT, null, 2));
	});

	it("is stable across repeated load and save", () => {
		const once = loadAndSave(SAVED_PROJECT);
		const twice = loadAndSave(once as typeof SAVED_PROJECT);
		expect(JSON.stringify(twice)).toBe(JSON.stringify(once));
	});

	it("opens a project with the removed zoom transition keys and saves it without them", () => {
		const older = structuredClone(SAVED_PROJECT);
		Object.assign(older.editor, {
			zoomInOverlapMs: 220,
			connectedZoomGapMs: 1200,
			connectedZoomDurationMs: 900,
			zoomInEasing: "smooth",
			zoomOutEasing: "snappy",
			connectedZoomEasing: "linear",
		});
		const saved = loadAndSave(older);
		expect(JSON.stringify(saved, null, 2)).toBe(JSON.stringify(SAVED_PROJECT, null, 2));
	});
});
