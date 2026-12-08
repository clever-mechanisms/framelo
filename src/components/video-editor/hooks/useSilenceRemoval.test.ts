import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorIds } from "@/lib/scene/editorIds";
import { type CaptionCue, DEFAULT_AUTO_CAPTION_SETTINGS } from "@/lib/scene/model/captions";
import { EDITOR_PREFERENCES_STORAGE_KEY } from "../presets/editorPreferences";
import type { TimelineState } from "../state/useTimelineState";
import { useSilenceRemoval } from "./useSilenceRemoval";

vi.mock("@/components/ui/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const VIDEO = "/rec/take.mp4";

function stubElectron(storedPreferences: unknown) {
	const detectRecordingSilences = vi.fn(async () => ({
		success: true as const,
		hasAudio: true as const,
		silences: [],
	}));
	const settings = new Map<string, unknown>([
		[EDITOR_PREFERENCES_STORAGE_KEY, storedPreferences],
	]);
	const api = {
		detectRecordingSilences,
		getAppSetting: (key: string) => settings.get(key) ?? null,
		setAppSetting: (key: string, value: unknown) => {
			settings.set(key, value);
			return true;
		},
	};
	vi.stubGlobal("electronAPI", api);
	vi.stubGlobal("window", { electronAPI: api });
	return { detectRecordingSilences, settings };
}

/** Renders the hook once (the server renderer runs no effects, so nothing is saved or detected). */
function renderHookOnce(autoCaptions: CaptionCue[] = [], language = "auto") {
	const noop = () => {};
	const timeline = {
		edit: {
			clipRegions: [{ id: "clip-1", startMs: 0, endMs: 10_000, speed: 1 }],
			zoomRegions: [],
			annotationRegions: [],
			audioRegions: [],
			autoCaptions,
			autoCaptionSettings: { ...DEFAULT_AUTO_CAPTION_SETTINGS, language },
		},
		applySnapshot: noop,
		setSelection: noop,
	} as unknown as TimelineState;
	const ids = new EditorIds();
	ids.syncFrom(timeline.edit);
	let result: ReturnType<typeof useSilenceRemoval> | undefined;
	function Probe() {
		result = useSilenceRemoval({
			timeline,
			ids,
			videoPlaybackRef: createRef(),
			currentSourcePath: VIDEO,
			duration: 10,
			audio: {
				sourceAudioFallbackStatus: "ready",
				sourceAudioFallbackPaths: [VIDEO],
				sourceAudioFallbackStartDelayMsByPath: {},
			},
			trackSettings: {},
			t: (_key, fallback = "") => fallback,
		});
		return null;
	}
	renderToStaticMarkup(createElement(Probe));
	if (!result) throw new Error("hook did not render");
	return result;
}

describe("useSilenceRemoval", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("starts from the remembered options and detects at the remembered threshold", () => {
		const { detectRecordingSilences } = stubElectron({
			silenceRemoval: {
				removeSilences: true,
				removeFillers: false,
				minSilenceMs: 2000,
				thresholdDb: -45,
			},
		});
		const controller = renderHookOnce();
		expect(controller.options).toEqual({
			removeSilences: true,
			removeFillers: false,
			minSilenceMs: 2000,
			thresholdDb: -45,
		});
		controller.analyze();
		expect(detectRecordingSilences).toHaveBeenCalledWith({
			sources: [{ path: VIDEO, startDelayMs: 0 }],
			videoDurationMs: 10_000,
			noiseDb: -45,
		});
	});

	it("uses today's defaults (-30 dB) without remembered options", () => {
		const { detectRecordingSilences } = stubElectron({});
		const controller = renderHookOnce();
		expect(controller.options.thresholdDb).toBe(-30);
		expect(controller.options.minSilenceMs).toBe(1000);
		controller.analyze();
		expect(detectRecordingSilences).toHaveBeenCalledWith(
			expect.objectContaining({ noiseDb: -30 }),
		);
	});

	it("looks for the fillers of the language whisper transcribed in", () => {
		stubElectron({});
		const cue = (language?: string): CaptionCue => ({
			id: "c1",
			startMs: 0,
			endMs: 1000,
			text: "äh ja",
			words: [
				{ text: "äh", startMs: 0, endMs: 300 },
				{ text: "ja", startMs: 500, endMs: 1000, leadingSpace: true },
			],
			...(language ? { language } : {}),
		});
		expect(renderHookOnce([cue("de")]).fillerLanguage).toBe("de");
		expect(renderHookOnce([cue()], "fr").fillerLanguage).toBe("fr");
		expect(renderHookOnce([cue()]).fillerLanguage).toBeNull();
	});
});
