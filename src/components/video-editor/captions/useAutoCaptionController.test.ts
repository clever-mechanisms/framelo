import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAutoCaptionController } from "./useAutoCaptionController";
import { projectExportableCaptionCues } from "./whisperModelHelpers";

const state = vi.hoisted(() => ({
	refs: [] as { current: unknown }[],
	refIndex: 0,
	states: [] as unknown[],
	stateIndex: 0,
	effects: [] as Array<() => void>,
}));
vi.mock("react", () => ({
	useCallback: (callback: unknown) => callback,
	useMemo: (factory: () => unknown) => factory(),
	useEffect: (effect: () => void) => {
		state.effects.push(effect);
	},
	useState: (initial: unknown) => {
		const index = state.stateIndex++;
		if (!(index in state.states)) {
			state.states[index] =
				typeof initial === "function" ? (initial as () => unknown)() : initial;
		}
		const setter = (next: unknown) => {
			state.states[index] =
				typeof next === "function"
					? (next as (prev: unknown) => unknown)(state.states[index])
					: next;
		};
		return [state.states[index], setter];
	},
	useRef: (current: unknown) => {
		const index = state.refIndex++;
		state.refs[index] ??= { current };
		return state.refs[index];
	},
}));
vi.mock("@/components/ui/toast", () => ({
	toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
vi.mock("@/lib/appSettings", () => ({
	loadAppSetting: () => null,
	saveAppSetting: vi.fn(),
}));

beforeEach(() => {
	state.refs = [];
	state.refIndex = 0;
	state.states = [];
	state.stateIndex = 0;
	state.effects = [];
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
	let complete!: (result: unknown) => void;
	const generateAutoCaptions = vi.fn(
		() =>
			new Promise((resolve) => {
				complete = resolve;
			}),
	);
	const importCaptionsFile = vi.fn();
	const exportCaptionsFile = vi.fn();
	vi.stubGlobal("window", {
		electronAPI: { generateAutoCaptions, importCaptionsFile, exportCaptionsFile },
	});
	const params = {
		videoSourcePath: "/recordings/a.mp4",
		videoPath: "file:///recordings/a.mp4",
		whisperModelPath: "/models/ggml-large-v3-turbo-q5_0.bin",
		isGeneratingCaptions: false,
		autoCaptionSettings: { language: "en" },
		setIsGeneratingCaptions: vi.fn(),
		update: vi.fn(),
		syncActiveVideoSource: vi.fn(),
		t: (key: string) => key,
	} as unknown as Parameters<typeof useAutoCaptionController>[0];
	const render = () => {
		state.refIndex = 0;
		state.stateIndex = 0;
		state.effects = [];
		return useAutoCaptionController(params);
	};
	return {
		params,
		render,
		generateAutoCaptions,
		importCaptionsFile,
		exportCaptionsFile,
		complete: (result: unknown) => complete(result),
	};
}

const cues = [{ id: "generated", startMs: 0, endMs: 1000, text: "Hello" }];

it("deduplicates requests and enables captions without resetting the active session", async () => {
	const test = setup();
	const controller = test.render();
	const pending = controller.handleGenerateAutoCaptions();
	await controller.handleGenerateAutoCaptions();
	expect(test.generateAutoCaptions).toHaveBeenCalledTimes(1);
	test.complete({ success: true, cues });
	await pending;
	expect(test.params.update).toHaveBeenCalledWith("autoCaptions", cues);
	expect(test.params.update).toHaveBeenCalledWith("autoCaptionSettings", expect.any(Function));
	expect(test.params.update).toHaveBeenCalledTimes(2);
	expect(test.params.syncActiveVideoSource).not.toHaveBeenCalled();
	expect(test.params.setIsGeneratingCaptions).toHaveBeenLastCalledWith(false);
});

it("forwards trimmed custom vocabulary as prompt to generateAutoCaptions", async () => {
	const test = setup();
	test.render().setCustomVocabulary("  Framelo, TypeScript  ");
	const controller = test.render();
	const pending = controller.handleGenerateAutoCaptions();
	expect(test.generateAutoCaptions).toHaveBeenCalledWith(
		expect.objectContaining({ prompt: "Framelo, TypeScript" }),
	);
	test.complete({ success: true, cues });
	await pending;
});

it("discards results after switching recordings", async () => {
	const test = setup();
	const pending = test.render().handleGenerateAutoCaptions();
	test.params.videoSourcePath = "/recordings/b.mp4";
	test.render();
	test.complete({ success: true, cues });
	await pending;
	expect(test.params.update).not.toHaveBeenCalled();
	expect(test.params.setIsGeneratingCaptions).toHaveBeenLastCalledWith(false);
});

it("preserves existing captions on failure and permits retry", async () => {
	const test = setup();
	const controller = test.render();
	const pending = controller.handleGenerateAutoCaptions();
	test.complete({ success: false, error: "Transcription failed" });
	await pending;
	expect(test.params.update).not.toHaveBeenCalled();
	const retry = controller.handleGenerateAutoCaptions();
	test.complete({ success: true, cues });
	await retry;
	expect(test.generateAutoCaptions).toHaveBeenCalledTimes(2);
	expect(test.params.update).toHaveBeenCalledWith("autoCaptions", cues);
});

it("imports and exports standalone subtitle files via IPC", async () => {
	const test = setup();
	const controller = test.render();
	test.importCaptionsFile.mockResolvedValueOnce({ success: true, cues });
	await controller.handleImportCaptionsFile();
	expect(test.params.update).toHaveBeenCalledWith("autoCaptions", cues);
	expect(test.params.update).toHaveBeenCalledWith("autoCaptionSettings", expect.any(Function));

	test.exportCaptionsFile.mockResolvedValueOnce({
		success: true,
		path: "/out/a.srt",
		format: "srt",
	});
	await controller.handleExportCaptionsFile([{ startMs: 0, endMs: 1000, text: "Hello" }]);
	expect(test.exportCaptionsFile).toHaveBeenCalledWith({
		cues: [{ startMs: 0, endMs: 1000, text: "Hello" }],
		format: "srt",
		suggestedName: "a",
	});
});

function setupModelActions() {
	const test = setup();
	const api = (window as unknown as { electronAPI: Record<string, unknown> }).electronAPI;
	const deleteWhisperSmallModel = vi.fn(async () => ({ success: true }));
	Object.assign(api, {
		deleteWhisperSmallModel,
		downloadWhisperSmallModel: vi.fn(() => new Promise(() => {})),
	});
	Object.assign(test.params, {
		setWhisperModelPath: vi.fn(),
		setDownloadedWhisperModelPath: vi.fn(),
		setWhisperModelDownloadStatus: vi.fn(),
		setWhisperModelDownloadProgress: vi.fn(),
	});
	return { ...test, deleteWhisperSmallModel };
}

it("removing another model while one downloads keeps the download state", async () => {
	const test = setupModelActions();
	void test.render().handleDownloadWhisperModel("large-v3-turbo-q8_0");
	vi.mocked(test.params.setWhisperModelDownloadStatus).mockClear();

	await test.render().handleDeleteWhisperModel("small-q5_1");

	expect(test.deleteWhisperSmallModel).toHaveBeenCalledWith("small-q5_1");
	expect(test.params.setWhisperModelDownloadStatus).not.toHaveBeenCalled();
});

it("removing a model file of the user's own deletes nothing and falls back", async () => {
	const test = setupModelActions();
	Object.assign(test.params, {
		whisperModelPath: "/Users/me/ggml-custom.bin",
		downloadedWhisperModelPath: "/models/ggml-large-v3-turbo-q5_0.bin",
	});

	await test.render().handleDeleteWhisperModel(undefined);

	expect(test.deleteWhisperSmallModel).not.toHaveBeenCalled();
	expect(test.params.setWhisperModelPath).toHaveBeenCalledWith(
		"/models/ggml-large-v3-turbo-q5_0.bin",
	);
});

it("preserves a mid-download tier switch when the in-flight download finishes", async () => {
	const test = setupModelActions();
	const api = (window as unknown as { electronAPI: Record<string, unknown> }).electronAPI;
	let progressListener:
		| ((event: {
				status: "idle" | "downloading" | "downloaded" | "error";
				progress: number;
				modelId?: string;
				path?: string;
		  }) => void)
		| null = null;
	let resolveDownload!: (result: { success: boolean; path?: string }) => void;

	const tierBPath = "/models/ggml-small-q5_1.bin";
	const tierAPath = "/models/ggml-large-v3-turbo-q8_0.bin";

	Object.assign(api, {
		onWhisperSmallModelDownloadProgress: vi.fn((listener) => {
			progressListener = listener;
			return () => {};
		}),
		getWhisperSmallModelStatus: vi.fn(async () => ({
			success: true,
			exists: true,
			path: tierBPath,
			models: [
				{
					id: "small-q5_1",
					tier: "fast",
					fileName: "ggml-small-q5_1.bin",
					sizeBytes: 190_085_487,
					exists: true,
					path: tierBPath,
				},
				{
					id: "large-v3-turbo-q5_0",
					tier: "recommended",
					fileName: "ggml-large-v3-turbo-q5_0.bin",
					sizeBytes: 574_041_195,
					exists: false,
					path: "",
					recommended: true,
				},
				{
					id: "large-v3-turbo-q8_0",
					tier: "best",
					fileName: "ggml-large-v3-turbo-q8_0.bin",
					sizeBytes: 874_188_075,
					exists: false,
					path: "",
				},
			],
		})),
		downloadWhisperSmallModel: vi.fn(
			() =>
				new Promise((resolve) => {
					resolveDownload = resolve;
				}),
		),
	});

	Object.assign(test.params, {
		whisperModelPath: null,
		setWhisperModelPath: vi.fn(
			(next: string | null | ((cur: string | null) => string | null)) => {
				test.params.whisperModelPath =
					typeof next === "function" ? next(test.params.whisperModelPath) : next;
			},
		),
	});

	test.render();
	for (const effect of state.effects) effect();
	await Promise.resolve();
	await Promise.resolve();

	expect(test.params.whisperModelPath).toBe(tierBPath);

	const downloadPromise = test.render().handleDownloadWhisperModel("large-v3-turbo-q8_0");
	test.render().handleSelectWhisperModel("small-q5_1");

	expect(test.render().selectedModelId).toBe("small-q5_1");
	expect(test.params.whisperModelPath).toBe(tierBPath);

	progressListener?.({
		status: "downloaded",
		progress: 100,
		modelId: "large-v3-turbo-q8_0",
		path: tierAPath,
	});
	resolveDownload({ success: true, path: tierAPath });
	await downloadPromise;

	const finalController = test.render();
	expect(finalController.selectedModelId).toBe("small-q5_1");
	expect(test.params.whisperModelPath).toBe(tierBPath);
	expect(finalController.whisperModels.find((m) => m.id === "large-v3-turbo-q8_0")).toMatchObject(
		{
			exists: true,
			path: tierAPath,
		},
	);
});

it("adopts a completed download when no active valid model exists yet", async () => {
	const test = setupModelActions();
	const api = (window as unknown as { electronAPI: Record<string, unknown> }).electronAPI;
	let resolveDownload!: (result: { success: boolean; path?: string }) => void;
	const tierAPath = "/models/ggml-large-v3-turbo-q8_0.bin";

	Object.assign(api, {
		downloadWhisperSmallModel: vi.fn(
			() =>
				new Promise((resolve) => {
					resolveDownload = resolve;
				}),
		),
	});
	Object.assign(test.params, {
		whisperModelPath: null,
		setWhisperModelPath: vi.fn(
			(next: string | null | ((cur: string | null) => string | null)) => {
				test.params.whisperModelPath =
					typeof next === "function" ? next(test.params.whisperModelPath) : next;
			},
		),
	});

	const downloadPromise = test.render().handleDownloadWhisperModel("large-v3-turbo-q8_0");
	test.render().handleSelectWhisperModel("small-q5_1");
	resolveDownload({ success: true, path: tierAPath });
	await downloadPromise;

	expect(test.render().selectedModelId).toBe("large-v3-turbo-q8_0");
	expect(test.params.whisperModelPath).toBe(tierAPath);
});

it("projects and filters exportable caption cues", () => {
	const projected = projectExportableCaptionCues(
		[
			{ id: "c1", startMs: 0, endMs: 1000, text: "Valid" },
			{ id: "c2", startMs: 1000, endMs: 2000, text: "   " },
		],
		[{ id: "clip-1", startMs: 0, endMs: 3000, speed: 1, muted: false }],
	);
	expect(projected).toEqual([{ startMs: 0, endMs: 1000, text: "Valid" }]);
});
