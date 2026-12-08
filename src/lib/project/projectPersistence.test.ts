import { afterEach, describe, expect, it, vi } from "vitest";
import { createCameraDriver, SpringCameraDriver } from "@/lib/scene/camera/cameraDriver";
import { EMPTY_EDIT_TIMELINE_STATE } from "@/lib/scene/editTimeline";
import { editTimelineReducer } from "@/lib/scene/editTimelineReducer";
import {
	DEFAULT_AUTO_CAPTION_SETTINGS,
	getDefaultCaptionFontFamily,
} from "@/lib/scene/model/captions";
import { ADVANCED_VERTICAL_PADDING_MAX } from "@/lib/scene/model/framing";
import { applyColorGradePreset, DEFAULT_COLOR_GRADE } from "../scene/frame/colorGrade";
import {
	createEditorHistoryStack,
	type EditorHistorySnapshot,
	recordEditorHistorySnapshot,
	undoEditorHistoryStack,
} from "./editorHistory";
import {
	createProjectData,
	legacyBorderRadiusPixelsToPercent,
	normalizeLoadedProjectEditor,
	normalizeProjectEditor,
	resolveVideoUrl,
	resolveWebcamVideoUrl,
} from "./projectPersistence";

afterEach(() => vi.unstubAllGlobals());

describe("resolveVideoUrl", () => {
	it("does not send an already renderable URL through the local-path IPC", async () => {
		const getLocalMediaUrl = vi.fn();
		vi.stubGlobal("window", { electronAPI: { getLocalMediaUrl } });

		await expect(resolveVideoUrl("http://127.0.0.1:1234/video?path=test")).resolves.toBe(
			"http://127.0.0.1:1234/video?path=test",
		);
		expect(getLocalMediaUrl).not.toHaveBeenCalled();
	});

	it("normalizes a file URL before requesting a local media URL", async () => {
		const getLocalMediaUrl = vi.fn().mockResolvedValue({
			success: true,
			url: "http://127.0.0.1:1234/video?path=clip",
		});
		vi.stubGlobal("window", { electronAPI: { getLocalMediaUrl } });

		await resolveVideoUrl("file:///Users/demo/My%20Clip.mp4");
		expect(getLocalMediaUrl).toHaveBeenCalledWith("/Users/demo/My Clip.mp4");
	});
});

describe("resolveWebcamVideoUrl", () => {
	it("is null without a webcam source", async () => {
		await expect(resolveWebcamVideoUrl(null)).resolves.toBeNull();
		await expect(resolveWebcamVideoUrl("", "http://127.0.0.1/cam")).resolves.toBeNull();
	});

	it("keeps the URL the editor already resolved", async () => {
		const getLocalMediaUrl = vi.fn();
		vi.stubGlobal("window", { electronAPI: { getLocalMediaUrl } });
		await expect(
			resolveWebcamVideoUrl("/cam.mov", "http://127.0.0.1:1234/video?path=cam"),
		).resolves.toBe("http://127.0.0.1:1234/video?path=cam");
		expect(getLocalMediaUrl).not.toHaveBeenCalled();
	});

	it("resolves a pending source to the media URL the preview gets, not a file URL", async () => {
		const getLocalMediaUrl = vi.fn().mockResolvedValue({
			success: true,
			url: "http://127.0.0.1:1234/video?path=cam",
		});
		vi.stubGlobal("window", { electronAPI: { getLocalMediaUrl } });
		await expect(resolveWebcamVideoUrl("/cam.mov", null)).resolves.toBe(
			"http://127.0.0.1:1234/video?path=cam",
		);
		await expect(resolveWebcamVideoUrl("/cam.mov", null)).resolves.toBe(
			await resolveVideoUrl("/cam.mov"),
		);
	});
});

describe("normalizeProjectEditor", () => {
	it("keeps the chosen caption font and falls back to the default for blank values", () => {
		const chosen = normalizeProjectEditor({
			autoCaptionSettings: {
				...DEFAULT_AUTO_CAPTION_SETTINGS,
				fontFamily: " Georgia, serif ",
			},
		});
		expect(chosen.autoCaptionSettings.fontFamily).toBe("Georgia, serif");
		const blank = normalizeProjectEditor({
			autoCaptionSettings: { ...DEFAULT_AUTO_CAPTION_SETTINGS, fontFamily: "  " },
		});
		expect(blank.autoCaptionSettings.fontFamily).toBe(getDefaultCaptionFontFamily());
	});

	it("opens legacy caption settings with backwards-compatible defaults and normalizes new style fields", () => {
		const legacy = normalizeProjectEditor({
			autoCaptionSettings: {
				enabled: true,
				fontSize: 36,
				textColor: "#FAFAFA",
				backgroundOpacity: 0.8,
			} as never,
		});
		expect(legacy.autoCaptionSettings).toMatchObject({
			enabled: true,
			fontSize: 36,
			fontWeight: 400,
			backgroundColor: "#000000",
			backgroundOpacity: 0.8,
			strokeWidth: 0,
			strokeColor: "#000000",
			textShadow: false,
			uppercase: false,
			verticalPosition: "bottom",
			highlightMode: "none",
			activeTextColor: "#FFFFFF",
			highlightColor: "#6366F1",
		});

		const styled = normalizeProjectEditor({
			autoCaptionSettings: {
				...DEFAULT_AUTO_CAPTION_SETTINGS,
				fontWeight: 800,
				backgroundColor: "#112233",
				strokeWidth: 9,
				strokeColor: "#abc",
				textShadow: true,
				uppercase: true,
				verticalPosition: "top",
				highlightMode: "pill",
				activeTextColor: "#ffe066",
				highlightColor: "#7c3aed",
			},
		});
		expect(styled.autoCaptionSettings).toMatchObject({
			fontWeight: 800,
			backgroundColor: "#112233",
			strokeWidth: 6,
			strokeColor: "#AABBCC",
			textShadow: true,
			uppercase: true,
			verticalPosition: "top",
			highlightMode: "pill",
			activeTextColor: "#FFE066",
			highlightColor: "#7C3AED",
		});

		const invalid = normalizeProjectEditor({
			autoCaptionSettings: {
				fontWeight: 550,
				verticalPosition: "left",
				highlightMode: "bounce",
				backgroundColor: "not-a-color",
				strokeWidth: -2,
			} as never,
		});
		expect(invalid.autoCaptionSettings).toMatchObject({
			fontWeight: 400,
			verticalPosition: "bottom",
			highlightMode: "none",
			backgroundColor: "#000000",
			strokeWidth: 0,
		});
	});

	it("opens older projects with the cursor press, idle hide and end freeze off", () => {
		const older = normalizeProjectEditor({ showCursor: true });
		expect(older).toMatchObject({
			cursorPressShrink: false,
			cursorHideWhenIdle: false,
			cursorHideWhenIdleDelayMs: 2000,
			cursorFreezeAtEndSeconds: 0,
		});

		const saved = normalizeProjectEditor({
			cursorPressShrink: true,
			cursorHideWhenIdle: true,
			cursorHideWhenIdleDelayMs: 1500,
			cursorFreezeAtEndSeconds: 1.5,
		});
		expect(normalizeProjectEditor(JSON.parse(JSON.stringify(saved)))).toMatchObject({
			cursorPressShrink: true,
			cursorHideWhenIdle: true,
			cursorHideWhenIdleDelayMs: 1500,
			cursorFreezeAtEndSeconds: 1.5,
		});
	});

	it("ignores retired temporal blur fields when opening an older project", () => {
		const savedEditor = {
			zoomMotionBlur: 0.6,
			zoomTemporalMotionBlur: 0.35,
			zoomMotionBlurSampleCount: 13,
			zoomMotionBlurShutterFraction: 0.94,
		};
		const normalized = normalizeProjectEditor(savedEditor);
		expect(normalized.zoomMotionBlur).toBe(0.6);
		for (const field of [
			"zoomTemporalMotionBlur",
			"zoomMotionBlurSampleCount",
			"zoomMotionBlurShutterFraction",
		]) {
			expect(normalized).not.toHaveProperty(field);
		}
	});
	it("clamps radius percentages", () => {
		expect(normalizeProjectEditor({ borderRadius: 75 }).borderRadius).toBe(50);
	});

	it("converts legacy 1080p-relative radius pixels to percentages", () => {
		expect(legacyBorderRadiusPixelsToPercent(54)).toBe(5);
	});

	it("opens version 1 radii as pixels and drops the stored blur tuning, like the editor", () => {
		const open = (version: number, editor: Record<string, unknown>) =>
			normalizeLoadedProjectEditor({ version, videoPath: "/v.mp4", editor });
		expect(open(1, { borderRadius: 54 }).borderRadius).toBe(5);
		expect(open(1, { borderRadius: 0 }).borderRadius).toBe(8);
		expect(open(2, { borderRadius: 54 }).borderRadius).toBe(50);
		expect(
			open(2, { zoomMotionBlurTuning: { maxDirectionalBlurPx: 10 } }).zoomMotionBlurTuning,
		).toEqual(normalizeProjectEditor({}).zoomMotionBlurTuning);
	});

	it("preserves the extended advanced vertical padding range", () => {
		const editor = normalizeProjectEditor({
			padding: {
				top: 240,
				bottom: ADVANCED_VERTICAL_PADDING_MAX,
				left: 22,
				right: 22,
				linked: false,
			},
		});

		expect(editor.padding).toMatchObject({
			top: 240,
			bottom: ADVANCED_VERTICAL_PADDING_MAX,
			left: 22,
			right: 22,
			linked: false,
		});
	});

	it("keeps linked padding clamped to the original range", () => {
		const editor = normalizeProjectEditor({
			padding: {
				top: ADVANCED_VERTICAL_PADDING_MAX,
				bottom: ADVANCED_VERTICAL_PADDING_MAX,
				left: ADVANCED_VERTICAL_PADDING_MAX,
				right: ADVANCED_VERTICAL_PADDING_MAX,
				linked: true,
			},
		});

		expect(editor.padding).toMatchObject({
			top: 100,
			bottom: 100,
			left: 100,
			right: 100,
			linked: true,
		});
	});

	it("migrates legacy webcam radius pixels to percentage roundness", () => {
		const editor = normalizeProjectEditor({
			webcam: {
				cornerRadius: 90,
				width: 40,
				height: 40,
			} as never,
		});

		expect(editor.webcam.roundness).toBeCloseTo(17.36, 1);
		expect(editor.webcam.cornerRadius).toBeUndefined();
	});

	it("uses the legacy webcam size when migrating radius pixels", () => {
		const editor = normalizeProjectEditor({
			webcam: {
				cornerRadius: 90,
				size: 80,
			} as never,
		});

		expect(editor.webcam.width).toBe(80);
		expect(editor.webcam.height).toBe(80);
		expect(editor.webcam.roundness).toBeCloseTo(4.34, 1);
	});

	it("opens projects saved before color grading with no grade, and keeps a saved grade", () => {
		expect(normalizeProjectEditor({}).colorGrade).toEqual(DEFAULT_COLOR_GRADE);

		const noir = applyColorGradePreset("noir");
		expect(normalizeProjectEditor({ colorGrade: noir }).colorGrade).toEqual(noir);
	});

	it("opens captions saved before cues carried a language unchanged, and keeps a saved one", () => {
		const old = { id: "c1", startMs: 0, endMs: 1000, text: "Hallo" };
		expect(normalizeProjectEditor({ autoCaptions: [old] }).autoCaptions).toEqual([old]);
		expect(
			normalizeProjectEditor({ autoCaptions: [{ ...old, language: "DE" }] }).autoCaptions,
		).toEqual([{ ...old, language: "de" }]);
		// Anything that is not a language code is dropped.
		expect(
			normalizeProjectEditor({
				autoCaptions: [
					{ ...old, language: "<b>" },
					{ ...old, id: "c2", language: 7 },
				],
			} as never).autoCaptions,
		).toEqual([old, { ...old, id: "c2" }]);
	});
});

describe("loaded clip sequence migration", () => {
	const saved = {
		clipRegions: [
			{ id: "a", startMs: 0, endMs: 2000, speed: 1 },
			{ id: "b", startMs: 3000, endMs: 6000, sourceStartMs: 5000, speed: 1 },
		],
		zoomRegions: [{ id: "zoom", startMs: 3500, endMs: 4500, depth: 2 }] as never,
		annotationRegions: [
			{ id: "annotation", startMs: 3500, endMs: 4500, content: "Keep", type: "text" },
		] as never,
		audioRegions: [
			{ id: "music", startMs: 3500, endMs: 7500, audioPath: "/music.wav", volume: 0.7 },
		],
		autoCaptions: [{ id: "cue", startMs: 5500, endMs: 6000, text: "Source timed" }],
		sourceAudioTrackSettingsByClip: { b: { system: { volume: 0.4, muted: false } } } as never,
	};
	it("migrates clips and connected tracks before they become editor state", () => {
		const editor = normalizeProjectEditor(saved);
		expect(editor.clipRegions[1]).toMatchObject({
			id: "b",
			startMs: 2000,
			endMs: 5000,
			sourceStartMs: 5000,
		});
		expect(editor.zoomRegions[0]).toMatchObject({ startMs: 2500, endMs: 3500 });
		expect(editor.annotationRegions[0]).toMatchObject({ startMs: 2500, endMs: 3500 });
		expect(editor.audioRegions[0]).toMatchObject({ startMs: 2500, endMs: 6500 });
		expect(editor.autoCaptions).toEqual(saved.autoCaptions);
		expect(editor.sourceAudioTrackSettingsByClip).toEqual(saved.sourceAudioTrackSettingsByClip);
		expect(normalizeProjectEditor(editor)).toMatchObject({
			clipRegions: editor.clipRegions,
			zoomRegions: editor.zoomRegions,
			annotationRegions: editor.annotationRegions,
			audioRegions: editor.audioRegions,
			autoCaptions: editor.autoCaptions,
		});
	});
	it("starts history at migrated footage, with only real edits to undo", () => {
		const editor = normalizeProjectEditor(saved);
		const snapshot = (
			value: ReturnType<typeof normalizeProjectEditor>,
		): EditorHistorySnapshot => ({
			clipRegions: value.clipRegions,
			zoomRegions: value.zoomRegions,
			annotationRegions: value.annotationRegions,
			audioRegions: value.audioRegions,
			speedRegions: value.speedRegions,
			autoCaptions: value.autoCaptions,
			selectedZoomId: null,
			selectedClipId: null,
			selectedAnnotationId: null,
			selectedAudioId: null,
		});
		const initial = snapshot(editor);
		const history = createEditorHistoryStack();
		expect(recordEditorHistorySnapshot(history, initial)).toBe("initialized");
		expect(recordEditorHistorySnapshot(history, snapshot(normalizeProjectEditor(editor)))).toBe(
			"unchanged",
		);
		expect(history.past).toEqual([]);
		const edited = { ...initial, clipRegions: [editor.clipRegions[0]] };
		expect(recordEditorHistorySnapshot(history, edited)).toBe("recorded");
		expect(undoEditorHistoryStack(history, edited)?.clipRegions).toEqual(editor.clipRegions);
		expect(history.past).toEqual([]);
	});
	it("preserves an explicit empty timeline and independent audio", () => {
		const editor = normalizeProjectEditor({ ...saved, clipRegions: [] });
		expect(editor.clipRegions).toEqual([]);
		expect(editor.audioRegions[0]).toMatchObject({ startMs: 3500, endMs: 7500 });
	});
});

it("reopens persisted local media URLs using the current server port", async () => {
	const getLocalMediaUrl = vi.fn().mockResolvedValue({
		success: true,
		url: "http://127.0.0.1:9999/video?path=%2Ftmp%2Fclip.mp4",
	});
	vi.stubGlobal("window", { electronAPI: { getLocalMediaUrl } });
	await expect(
		resolveVideoUrl("http://127.0.0.1:1234/video?path=%2Ftmp%2Fclip.mp4"),
	).resolves.toContain(":9999/");
	expect(getLocalMediaUrl).toHaveBeenCalledWith("/tmp/clip.mp4");
});

describe("annotations across the canvas and imported webcam ranges", () => {
	it("preserves annotations outside the recording rectangle and webcam visibility when a project is reopened", () => {
		const editor = normalizeProjectEditor({
			annotationRegions: [
				{
					id: "outside",
					startMs: 0,
					endMs: 1000,
					type: "text",
					position: { x: -12, y: 110 },
					size: { width: 140, height: 20 },
				},
			] as never,
			webcam: {
				sourcePath: "/sequence-webcam.mp4",
				visibleRanges: [{ startMs: 1200, endMs: 2000 }],
			} as never,
		});
		expect(editor.annotationRegions[0].position).toEqual({ x: -12, y: 110 });
		expect(editor.annotationRegions[0].size.width).toBe(140);
		expect(normalizeProjectEditor(editor).annotationRegions).toEqual(editor.annotationRegions);
		expect(normalizeProjectEditor(editor).webcam.visibleRanges).toEqual([
			{ startMs: 1200, endMs: 2000 },
		]);
	});
});

it("discards inverted saved source bounds while preserving the in-point", () => {
	const editor = normalizeProjectEditor({
		clipRegions: [
			{
				id: "clip",
				startMs: 0,
				endMs: 1000,
				sourceStartMs: 5000,
				sourceMinMs: 6000,
				sourceMaxMs: 4000,
				speed: 0,
			},
		],
	});
	expect(editor.clipRegions[0]).toMatchObject({ sourceStartMs: 5000, speed: 1 });
	expect(editor.clipRegions[0].sourceMinMs).toBeUndefined();
	expect(editor.clipRegions[0].sourceMaxMs).toBeUndefined();
});

it("ignores legacy export preferences when opening and resaving a project", async () => {
	const { createProjectData } = await import("./projectPersistence");
	const legacyEditor = {
		wallpaper: "#112233",
		exportQuality: "high",
		exportFormat: "gif",
		mp4FrameRate: 60,
		publishDestination: "local",
		whisperModelPath: "/machine/model.bin",
	};
	const loaded = normalizeProjectEditor(legacyEditor);
	expect(loaded.wallpaper).toBe("#112233");
	for (const key of [
		"exportQuality",
		"exportFormat",
		"mp4FrameRate",
		"publishDestination",
		"whisperModelPath",
	]) {
		expect(loaded).not.toHaveProperty(key);
		expect(createProjectData("/clip.mp4", legacyEditor).editor).not.toHaveProperty(key);
	}
	expect(legacyEditor.exportQuality).toBe("high");
});

describe("zoom engine", () => {
	it("keeps projects saved without a zoom engine on the legacy camera", () => {
		expect(normalizeProjectEditor({}).zoomEngine).toBe("legacy");
		const oldProject = normalizeProjectEditor({
			zoomRegions: [
				{
					id: "zoom-1",
					startMs: 1000,
					endMs: 3000,
					depth: 3,
					focus: { cx: 0.3, cy: 0.6 },
					mode: "auto",
				},
			],
			connectZooms: true,
			zoomMotionBlur: 0.35,
		});
		expect(oldProject.zoomEngine).toBe("legacy");
		// Nothing else about its zooms changes.
		expect(oldProject.zoomRegions).toEqual([
			{
				id: "zoom-1",
				startMs: 1000,
				endMs: 3000,
				depth: 3,
				focus: { cx: 0.3, cy: 0.6 },
				mode: "auto",
			},
		]);
		expect(oldProject.zoomMotionBlur).toBe(0.35);
		// The preview and both exporters build their camera from these settings: no
		// timeline, so they keep running the legacy camera code unchanged.
		expect(createCameraDriver(oldProject)).toBeInstanceOf(SpringCameraDriver);
		// Re-saving keeps it on the legacy camera.
		const resaved = createProjectData("/clip.mp4", oldProject);
		expect(normalizeProjectEditor(JSON.parse(JSON.stringify(resaved.editor))).zoomEngine).toBe(
			"legacy",
		);
	});

	it("round-trips the timeline engine and rejects unknown values", () => {
		const saved = createProjectData("/clip.mp4", { zoomEngine: "timeline" });
		expect(saved.editor.zoomEngine).toBe("timeline");
		expect(normalizeProjectEditor(saved.editor).zoomEngine).toBe("timeline");
		expect(
			normalizeProjectEditor({ zoomEngine: "cap" as unknown as "timeline" }).zoomEngine,
		).toBe("legacy");
	});
});

it("opens projects saved before GIF export returned exactly as before (B10)", async () => {
	const { createProjectData } = await import("./projectPersistence");
	// A pre-B10 project: real edits, plus the gif.js-era preference keys some files still carry.
	const edits = {
		wallpaper: "#112233",
		padding: 12,
		zoomRegions: [
			{ id: "z1", startMs: 1_000, endMs: 3_000, depth: 2, focus: { cx: 0.4, cy: 0.6 } },
		],
		speedRegions: [{ id: "s1", startMs: 4_000, endMs: 6_000, speed: 2 }],
	};
	const legacyEditor = {
		...edits,
		exportFormat: "gif",
		gifFrameRate: 20,
		gifLoop: true,
		gifSizePreset: "large",
	};
	// GIF export adds no project fields: the legacy keys are dropped and the edits normalize
	// exactly like the same project without them, so it renders identically.
	expect(normalizeProjectEditor(legacyEditor)).toEqual(normalizeProjectEditor(edits));
	expect(createProjectData("/clip.mp4", legacyEditor).editor).toEqual(edits);
	// The new app-wide GIF preferences never leak into a project either.
	const withNewPrefs = { ...edits, gifExportFrameRate: 30, gifExportSize: "1080p" };
	expect(normalizeProjectEditor(withNewPrefs)).toEqual(normalizeProjectEditor(edits));
	expect(createProjectData("/clip.mp4", withNewPrefs).editor).toEqual(edits);
});

describe("legacy speedRegions migration", () => {
	it("folds legacy speedRegions into clip.speed on load without drifting caption timings", () => {
		const loaded = normalizeLoadedProjectEditor({
			version: 2,
			videoPath: "/demo.mp4",
			editor: {
				clipRegions: [
					{ id: "clip-1", startMs: 0, endMs: 10_000, sourceStartMs: 0, speed: 1 },
				],
				speedRegions: [{ id: "speed-1", startMs: 4_000, endMs: 6_000, speed: 2 }],
				zoomRegions: [
					{
						id: "zoom-1",
						startMs: 2_000,
						endMs: 8_000,
						depth: 2,
						focus: { cx: 0.5, cy: 0.5 },
					},
				],
				audioRegions: [
					{
						id: "audio-1",
						startMs: 7_000,
						endMs: 9_000,
						audioPath: "/bg.wav",
						volume: 0.8,
					},
				],
				autoCaptions: [
					{ id: "cue-before", startMs: 1_000, endMs: 2_000, text: "Before speed" },
					{ id: "cue-fast", startMs: 4_000, endMs: 6_000, text: "During speed" },
					{ id: "cue-after", startMs: 7_000, endMs: 8_000, text: "After speed" },
				],
				sourceAudioTrackSettingsByClip: {
					"clip-1": { system: { volume: 0.5, muted: false } },
				} as never,
			},
		});

		expect(loaded.speedRegions).toEqual([]);
		expect(loaded.clipRegions).toEqual([
			expect.objectContaining({
				id: "clip-1",
				startMs: 0,
				endMs: 4_000,
				sourceStartMs: 0,
				speed: 1,
			}),
			expect.objectContaining({
				id: "clip-1-speed-1",
				startMs: 4_000,
				endMs: 5_000,
				sourceStartMs: 4_000,
				speed: 2,
			}),
			expect.objectContaining({
				id: "clip-1-speed-2",
				startMs: 5_000,
				endMs: 9_000,
				sourceStartMs: 6_000,
				speed: 1,
			}),
		]);
		expect(loaded.sourceAudioTrackSettingsByClip["clip-1-speed-1"]).toEqual({
			system: { volume: 0.5, muted: false },
		});
		expect(loaded.zoomRegions[0]).toMatchObject({ startMs: 2_000, endMs: 7_000 });
		expect(loaded.audioRegions[0]).toMatchObject({ startMs: 6_000, endMs: 8_000 });
	});

	it("folds legacy speedRegions from pre-clip projects once source duration initializes clips", () => {
		const loaded = normalizeLoadedProjectEditor({
			version: 1,
			videoPath: "/legacy.mp4",
			editor: {
				speedRegions: [{ id: "speed-1", startMs: 2_000, endMs: 6_000, speed: 2 }],
				autoCaptions: [{ id: "cue-1", startMs: 7_000, endMs: 8_000, text: "After speed" }],
			},
		});
		const started = editTimelineReducer(EMPTY_EDIT_TIMELINE_STATE, {
			type: "startEdit",
			snapshot: loaded,
			clipsSetUp: false,
		});
		const initialized = editTimelineReducer(started, {
			type: "initFromSource",
			durationMs: 10_000,
		});

		expect(initialized.edit.speedRegions).toEqual([]);
		expect(initialized.edit.clipRegions).toEqual([
			expect.objectContaining({ id: "clip-1", startMs: 0, endMs: 2_000, speed: 1 }),
			expect.objectContaining({
				id: "clip-1-speed-1",
				startMs: 2_000,
				endMs: 4_000,
				speed: 2,
			}),
			expect.objectContaining({
				id: "clip-1-speed-2",
				startMs: 4_000,
				endMs: 8_000,
				speed: 1,
			}),
		]);
	});
});

describe("audio region fade persistence", () => {
	it("loads legacy audio regions without fades and round-trips clamped fadeInMs/fadeOutMs", () => {
		const legacy = normalizeProjectEditor({
			audioRegions: [
				{ id: "a1", startMs: 0, endMs: 5000, audioPath: "/bg.wav", volume: 0.8 },
			],
		});
		expect(legacy.audioRegions[0]).not.toHaveProperty("fadeInMs");
		expect(legacy.audioRegions[0]).not.toHaveProperty("fadeOutMs");

		const withFades = normalizeProjectEditor({
			audioRegions: [
				{
					id: "a2",
					startMs: 0,
					endMs: 8000,
					audioPath: "/bg.wav",
					volume: 1,
					normalize: true,
					fadeInMs: 1200,
					fadeOutMs: 9999,
				},
			],
		});
		expect(withFades.audioRegions[0]).toMatchObject({
			normalize: true,
			fadeInMs: 1200,
			fadeOutMs: 5000,
		});
	});
});
