import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	exec: vi.fn(),
	readFile: vi.fn(),
	rm: vi.fn(),
	companions: vi.fn(),
	delay: vi.fn(),
	session: vi.fn(),
	silent: vi.fn(),
}));
vi.mock("node:child_process", () => ({
	execFile: (...args: unknown[]) => {
		const callback = args.pop() as (error: Error | null, result: unknown) => void;
		Promise.resolve()
			.then(() => mocks.exec(...args))
			.then(
				(result) => callback(null, result ?? { stderr: "" }),
				(error) => callback(error, undefined),
			);
	},
	spawnSync: vi.fn(),
}));
vi.mock("node:fs/promises", () => ({
	default: {
		access: vi.fn().mockResolvedValue(undefined),
		readFile: mocks.readFile,
		rm: mocks.rm,
	},
}));
vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));
vi.mock("../ffmpeg/binary", () => ({ getFfmpegBinaryPath: () => "/ffmpeg" }));
vi.mock("../paths/binaries", () => ({ getBundledWhisperExecutableCandidates: () => ["/whisper"] }));
vi.mock("../project/session", () => ({ resolveRecordingSession: mocks.session }));
vi.mock("../recording/companionAudio", () => ({
	getUsableCompanionAudioCandidates: mocks.companions,
	getCompanionAudioStartDelayMs: mocks.delay,
	isCompanionAudioSilent: mocks.silent,
}));
vi.mock("../../ipcCore/utils", () => ({ normalizeVideoSourcePath: (value: string) => value }));

import {
	generateAutoCaptionsFromVideo,
	getWhisperThreadCount,
	resolveWhisperExecutablePath,
	sanitizeWhisperPrompt,
} from "./generate";

const options = { videoPath: "/video.mp4", whisperModelPath: "/model.bin" };
const srt = "1\n00:00:00,000 --> 00:00:02,000\nHello world.\n";
const json = JSON.stringify({
	transcription: [
		{
			offsets: { from: 0, to: 2000 },
			text: "Hello world.",
			tokens: [
				{ text: "Hello", offsets: { from: 0, to: 900 } },
				{ text: " world.", offsets: { from: 900, to: 2000 } },
			],
		},
	],
});

beforeEach(() => {
	vi.clearAllMocks();
	mocks.session.mockReset().mockResolvedValue(null);
	mocks.companions.mockReset().mockResolvedValue([]);
	mocks.delay.mockReset().mockResolvedValue(null);
	mocks.silent.mockReset().mockResolvedValue(false);
	mocks.exec.mockReset().mockResolvedValue({ stderr: "" });
	mocks.readFile
		.mockReset()
		.mockImplementation(async (file: string) => (file.endsWith(".json") ? json : srt));
	mocks.rm.mockResolvedValue(undefined);
});

const whisperCalls = () => mocks.exec.mock.calls.filter(([file]) => file === "/whisper");

describe("caption generation pipeline", () => {
	it("tries linked webcam audio when the recording decodes to digital silence", async () => {
		mocks.session.mockResolvedValue({ webcamPath: "/webcam.mp4" });
		mocks.silent.mockResolvedValueOnce(true);
		const result = await generateAutoCaptionsFromVideo(options);
		expect(result.audioSourceLabel).toBe("linked webcam recording");
		expect(whisperCalls()).toHaveLength(1);
		expect(mocks.exec.mock.calls[1][1]).toEqual(expect.arrayContaining(["-i", "/webcam.mp4"]));
	});

	it("does not invoke Whisper when every extracted source is silent", async () => {
		mocks.session.mockResolvedValue({ webcamPath: "/webcam.mp4" });
		mocks.silent.mockResolvedValue(true);
		await expect(generateAutoCaptionsFromVideo(options)).rejects.toThrow("No non-silent audio");
		expect(whisperCalls()).toHaveLength(0);
		expect(mocks.rm).toHaveBeenCalledTimes(3);
	});

	it("transcribes both sidecars independently, preserving the microphone delay", async () => {
		mocks.companions.mockResolvedValue([
			{
				layout: "pcm-wav",
				micPath: "/video.mic.wav",
				systemPath: "/video.system.wav",
				usablePaths: ["/video.system.wav", "/video.mic.wav"],
			},
		]);
		mocks.delay.mockResolvedValue(450);
		const result = await generateAutoCaptionsFromVideo(options);
		expect(result.audioSourceLabel).toBe("microphone and system audio");
		expect(whisperCalls()).toHaveLength(2);
		expect(mocks.exec.mock.calls.some(([, args]) => args.includes("/video.system.wav"))).toBe(
			true,
		);
		expect(mocks.exec.mock.calls[0][1]).toEqual(
			expect.arrayContaining(["-i", "/video.mic.wav", "-af", "adelay=450:all=1"]),
		);
	});

	it("falls back to embedded audio when the microphone cannot be extracted", async () => {
		mocks.companions.mockResolvedValue([
			{
				layout: "pcm-wav",
				micPath: "/video.mic.wav",
				systemPath: "/video.system.wav",
				usablePaths: ["/video.mic.wav"],
			},
		]);
		mocks.exec.mockImplementation(async (_file: string, args: string[]) => {
			if (args.includes("/video.mic.wav")) throw new Error("unreadable microphone");
			return { stderr: "" };
		});
		expect((await generateAutoCaptionsFromVideo(options)).cues[0].text).toBe("Hello world.");
	});

	it("extracts mono audio, transcribes, segments word timings and cleans up", async () => {
		const result = await generateAutoCaptionsFromVideo(options);
		expect(result.cues[0].text).toBe("Hello world.");
		expect(result.cues[0].words).toHaveLength(2);
		expect(mocks.exec.mock.calls[0][1]).toEqual(
			expect.arrayContaining(["-ac", "1", "-ar", "16000"]),
		);
		expect(whisperCalls()).toHaveLength(1);
		expect(whisperCalls()[0][1]).toEqual(
			expect.arrayContaining(["-mc", "0", "-sns", "-t", String(getWhisperThreadCount())]),
		);
		expect(whisperCalls()[0][1]).not.toContain("--prompt");
		expect(mocks.rm).toHaveBeenCalledTimes(3);
	});

	it("passes sanitized --prompt when custom vocabulary is provided", async () => {
		await generateAutoCaptionsFromVideo({
			...options,
			prompt: "  Framelo,\n\tWhisper.cpp   TypeScript  ",
		});
		expect(whisperCalls()).toHaveLength(1);
		expect(whisperCalls()[0][1]).toEqual(
			expect.arrayContaining(["--prompt", "Framelo, Whisper.cpp TypeScript"]),
		);
	});

	it("retries once on CPU (-ng) when GPU execution fails with non-zero exit", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		mocks.exec.mockImplementation(async (file: string, args: string[]) => {
			if (file === "/whisper" && !args.includes("-ng")) {
				throw Object.assign(new Error("ggml_metal_init failed"), { code: 1 });
			}
			return { stderr: "" };
		});
		const result = await generateAutoCaptionsFromVideo(options);
		expect(result.cues[0].text).toBe("Hello world.");
		expect(whisperCalls()).toHaveLength(2);
		expect(whisperCalls()[0][1]).not.toContain("-ng");
		expect(whisperCalls()[1][1]).toContain("-ng");
	});

	it("does not retry on CPU when execution was canceled by user", async () => {
		mocks.exec.mockImplementation(async (file: string) => {
			if (file === "/whisper") {
				throw Object.assign(new Error("canceled"), { killed: true, signal: "SIGTERM" });
			}
			return { stderr: "" };
		});
		await expect(generateAutoCaptionsFromVideo(options)).rejects.toThrow("canceled");
		expect(whisperCalls()).toHaveLength(1);
	});

	it("retries SRT only for a runtime that rejects full JSON", async () => {
		mocks.exec.mockImplementation(async (file: string, args: string[]) => {
			if (file === "/whisper" && args.includes("-ojf"))
				throw new Error("unknown argument: -ojf");
			return { stderr: "" };
		});
		expect((await generateAutoCaptionsFromVideo(options)).cues).toHaveLength(1);
		expect(whisperCalls()).toHaveLength(2);
		expect(whisperCalls()[1][1]).not.toContain("-ojf");
	});

	it("keeps transcription when optional silence detection fails", async () => {
		mocks.exec.mockImplementation(async (_file: string, args: string[]) => {
			if (args.includes("-af")) throw new Error("silence filter failed");
			return { stderr: "" };
		});
		expect((await generateAutoCaptionsFromVideo(options)).cues[0].text).toBe("Hello world.");
	});
});

it("falls back to linked webcam audio when mic exists and other secondary sources fail", async () => {
	mocks.session.mockResolvedValue({ webcamPath: "/webcam.mp4" });
	mocks.companions.mockResolvedValue([
		{
			layout: "pcm-wav",
			micPath: "/video.mic.wav",
			systemPath: "/video.system.wav",
			usablePaths: ["/video.mic.wav", "/video.system.wav"],
		},
	]);
	mocks.exec.mockImplementation(async (file: string, args: string[]) => {
		if (file === "/ffmpeg" && args.includes("pcm_s16le")) {
			const source = args[args.indexOf("-i") + 1];
			if (source === "/video.mp4" || source === "/video.system.wav")
				throw new Error("No audio");
		}
		return { stderr: "" };
	});
	const result = await generateAutoCaptionsFromVideo(options);
	expect(result.cues.length).toBeGreaterThan(0);
	expect(
		mocks.exec.mock.calls.some(
			([file, args]) => file === "/ffmpeg" && args.includes("/webcam.mp4"),
		),
	).toBe(true);
});

describe("whisper CLI tuning helpers", () => {
	it("caps P-core threads with Orca's benchmarked formula", () => {
		expect(getWhisperThreadCount(2)).toBe(2);
		expect(getWhisperThreadCount(4)).toBe(4);
		expect(getWhisperThreadCount(8)).toBe(4);
		expect(getWhisperThreadCount(10)).toBe(5);
		expect(getWhisperThreadCount(12)).toBe(6);
		expect(getWhisperThreadCount(16)).toBe(8);
		expect(getWhisperThreadCount(32)).toBe(8);
	});

	it("sanitizes and bounds custom vocabulary prompts", () => {
		expect(sanitizeWhisperPrompt(undefined)).toBeNull();
		expect(sanitizeWhisperPrompt("   \n\t  ")).toBeNull();
		expect(sanitizeWhisperPrompt("  Framelo\nNext.js\t  API ")).toBe("Framelo Next.js API");
		expect(sanitizeWhisperPrompt("a".repeat(700))?.length).toBe(500);
	});
});

describe("whisper runtime lookup", () => {
	const allowOnly = (...executables: string[]) =>
		vi.mocked(fs.access).mockImplementation(async (file) => {
			if (!executables.includes(String(file))) throw new Error("ENOENT");
		});

	afterEach(() => {
		vi.mocked(fs.access).mockResolvedValue(undefined);
	});

	it("prefers the bundled runtime over installed ones", async () => {
		allowOnly("/whisper", "/opt/homebrew/bin/whisper-cli");
		await expect(resolveWhisperExecutablePath()).resolves.toBe("/whisper");
	});

	it("checks fixed install locations, never PATH", async () => {
		allowOnly("/usr/local/bin/whisper-cpp", "/usr/bin/whisper");
		const originalPath = process.env.PATH;
		process.env.PATH = "/tmp/untrusted-bin";
		try {
			await expect(resolveWhisperExecutablePath()).resolves.toBe(
				"/usr/local/bin/whisper-cpp",
			);
			allowOnly("/usr/bin/whisper", "/tmp/untrusted-bin/whisper-cli");
			await expect(resolveWhisperExecutablePath()).resolves.toBe("/usr/bin/whisper");
			allowOnly("/tmp/untrusted-bin/whisper-cli");
			await expect(resolveWhisperExecutablePath()).rejects.toThrow("No Whisper runtime");
		} finally {
			process.env.PATH = originalPath;
		}
		expect(spawnSync).not.toHaveBeenCalled();
	});
});
