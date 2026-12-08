import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTO_GENERATE_CAPTIONS_SETTING } from "@/lib/recordingPreferences";
import { FreshRecordingAutoCaptions } from "../state/freshRecordingAutoCaptions";
import { useFreshRecordingAutoCaptions } from "./useFreshRecordingAutoCaptions";

const hookState = vi.hoisted(() => ({
	effects: [] as Array<() => undefined | (() => void)>,
	cleanups: [] as Array<() => void>,
}));

vi.mock("react", () => ({
	useEffect: (effect: () => undefined | (() => void)) => {
		hookState.effects.push(effect);
	},
}));

function flushEffects() {
	const effects = hookState.effects.splice(0);
	for (const effect of effects) {
		const cleanup = effect();
		if (typeof cleanup === "function") hookState.cleanups.push(cleanup);
	}
}

async function flushMicrotasks() {
	await Promise.resolve();
	await Promise.resolve();
}

describe("useFreshRecordingAutoCaptions", () => {
	let settings: Map<string, unknown>;
	let getWhisperSmallModelStatus: ReturnType<typeof vi.fn>;
	let downloadWhisperSmallModel: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		hookState.effects = [];
		hookState.cleanups = [];
		settings = new Map();
		getWhisperSmallModelStatus = vi.fn(async () => ({
			success: true,
			exists: true,
			path: "/models/ggml-small.bin",
		}));
		downloadWhisperSmallModel = vi.fn();
		const target = new EventTarget();
		const electronAPI = {
			getAppSetting: (key: string) => settings.get(key) ?? null,
			setAppSetting: (key: string, value: unknown) => {
				settings.set(key, value);
				return true;
			},
			getWhisperSmallModelStatus,
			downloadWhisperSmallModel,
		};
		vi.stubGlobal("electronAPI", electronAPI);
		vi.stubGlobal("window", Object.assign(target, { electronAPI }));
	});

	afterEach(() => {
		for (const cleanup of hookState.cleanups.splice(0)) cleanup();
		vi.unstubAllGlobals();
	});

	it("fires once when enabled, fresh recording is ready, model is installed, and there are no captions", async () => {
		settings.set(AUTO_GENERATE_CAPTIONS_SETTING, true);
		const freshCaptions = new FreshRecordingAutoCaptions();
		freshCaptions.awaitRecording("file:///rec.mp4");
		const handleGenerateAutoCaptions = vi.fn(async () => undefined);

		const params = {
			videoPath: "file:///rec.mp4",
			loading: false,
			isPreviewReady: true,
			autoCaptionsCount: 0,
			isGeneratingCaptions: false,
			whisperModelPath: "/models/ggml-small.bin",
			whisperModelDownloadStatus: "downloaded" as const,
			freshCaptions,
			handleGenerateAutoCaptions,
		};

		useFreshRecordingAutoCaptions(params);
		flushEffects();
		await flushMicrotasks();

		expect(handleGenerateAutoCaptions).toHaveBeenCalledTimes(1);
		expect(downloadWhisperSmallModel).not.toHaveBeenCalled();

		// Re-rendering does not trigger a second generation.
		useFreshRecordingAutoCaptions(params);
		flushEffects();
		await flushMicrotasks();
		expect(handleGenerateAutoCaptions).toHaveBeenCalledTimes(1);
	});

	it("does not fire when the preference is off, when no model is installed, when captions exist, or on reopened projects", async () => {
		const handleGenerateAutoCaptions = vi.fn(async () => undefined);

		// 1. Preference off (default)
		const fresh1 = new FreshRecordingAutoCaptions();
		fresh1.awaitRecording("file:///rec1.mp4");
		useFreshRecordingAutoCaptions({
			videoPath: "file:///rec1.mp4",
			loading: false,
			isPreviewReady: true,
			autoCaptionsCount: 0,
			isGeneratingCaptions: false,
			whisperModelPath: "/models/ggml-small.bin",
			whisperModelDownloadStatus: "downloaded",
			freshCaptions: fresh1,
			handleGenerateAutoCaptions,
		});
		flushEffects();
		await flushMicrotasks();
		expect(handleGenerateAutoCaptions).not.toHaveBeenCalled();

		// 2. Preference on, but no local Whisper model installed
		settings.set(AUTO_GENERATE_CAPTIONS_SETTING, true);
		getWhisperSmallModelStatus.mockResolvedValueOnce({
			success: true,
			exists: false,
			path: "/models/ggml-small.bin",
		});
		const fresh2 = new FreshRecordingAutoCaptions();
		fresh2.awaitRecording("file:///rec2.mp4");
		useFreshRecordingAutoCaptions({
			videoPath: "file:///rec2.mp4",
			loading: false,
			isPreviewReady: true,
			autoCaptionsCount: 0,
			isGeneratingCaptions: false,
			whisperModelPath: null,
			whisperModelDownloadStatus: "idle",
			freshCaptions: fresh2,
			handleGenerateAutoCaptions,
		});
		flushEffects();
		await flushMicrotasks();
		expect(handleGenerateAutoCaptions).not.toHaveBeenCalled();
		expect(downloadWhisperSmallModel).not.toHaveBeenCalled();

		// 3. Existing captions already present
		const fresh3 = new FreshRecordingAutoCaptions();
		fresh3.awaitRecording("file:///rec3.mp4");
		useFreshRecordingAutoCaptions({
			videoPath: "file:///rec3.mp4",
			loading: false,
			isPreviewReady: true,
			autoCaptionsCount: 3,
			isGeneratingCaptions: false,
			whisperModelPath: "/models/ggml-small.bin",
			whisperModelDownloadStatus: "downloaded",
			freshCaptions: fresh3,
			handleGenerateAutoCaptions,
		});
		flushEffects();
		await flushMicrotasks();
		expect(handleGenerateAutoCaptions).not.toHaveBeenCalled();

		// 4. Reopened existing project (never marked as awaiting)
		const fresh4 = new FreshRecordingAutoCaptions();
		useFreshRecordingAutoCaptions({
			videoPath: "file:///project-video.mp4",
			loading: false,
			isPreviewReady: true,
			autoCaptionsCount: 0,
			isGeneratingCaptions: false,
			whisperModelPath: "/models/ggml-small.bin",
			whisperModelDownloadStatus: "downloaded",
			freshCaptions: fresh4,
			handleGenerateAutoCaptions,
		});
		flushEffects();
		await flushMicrotasks();
		expect(handleGenerateAutoCaptions).not.toHaveBeenCalled();
	});

	it("waits until whisperModelPath hydrates when small model exists on disk, then fires once", async () => {
		settings.set(AUTO_GENERATE_CAPTIONS_SETTING, true);
		const freshCaptions = new FreshRecordingAutoCaptions();
		freshCaptions.awaitRecording("file:///rec-hydrate.mp4");
		const handleGenerateAutoCaptions = vi.fn(async () => undefined);

		// First render before useAutoCaptionController finishes setting whisperModelPath
		useFreshRecordingAutoCaptions({
			videoPath: "file:///rec-hydrate.mp4",
			loading: false,
			isPreviewReady: true,
			autoCaptionsCount: 0,
			isGeneratingCaptions: false,
			whisperModelPath: null,
			whisperModelDownloadStatus: "idle",
			freshCaptions,
			handleGenerateAutoCaptions,
		});
		flushEffects();
		await flushMicrotasks();
		expect(handleGenerateAutoCaptions).not.toHaveBeenCalled();
		expect(freshCaptions.isAwaiting("file:///rec-hydrate.mp4")).toBe(true);

		// Second render once whisperModelPath is populated
		useFreshRecordingAutoCaptions({
			videoPath: "file:///rec-hydrate.mp4",
			loading: false,
			isPreviewReady: true,
			autoCaptionsCount: 0,
			isGeneratingCaptions: false,
			whisperModelPath: "/models/ggml-small.bin",
			whisperModelDownloadStatus: "downloaded",
			freshCaptions,
			handleGenerateAutoCaptions,
		});
		flushEffects();
		await flushMicrotasks();
		expect(handleGenerateAutoCaptions).toHaveBeenCalledTimes(1);
	});
});
