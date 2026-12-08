import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
	app: {
		getGPUFeatureStatus: vi.fn(() => ({
			video_decode: "enabled",
			video_encode: "enabled",
			webgl: "enabled",
			webgpu: "enabled",
		})),
		getGPUInfo: vi.fn(async () => ({ gpuDevice: [] })),
		getPath: vi.fn(() => process.env.TMPDIR ?? process.cwd()),
		isPackaged: false,
	},
}));

vi.mock("../ffmpeg/binary", () => ({
	getFfmpegBinaryPath: vi.fn(() => "ffmpeg"),
}));

vi.mock("../../ipcCore/state", () => ({
	ipcState: { cachedNativeVideoEncoder: null },
	setCachedNativeVideoEncoder: vi.fn(),
}));

const fsMocks = vi.hoisted(() => ({
	writeFile: vi.fn(async () => undefined),
	readFile: vi.fn(),
	stat: vi.fn(async () => ({ size: 5_000_000_000 })),
	unlink: vi.fn(async () => undefined),
	rm: vi.fn(async () => undefined),
	rmSync: vi.fn(() => undefined),
}));

vi.mock("node:fs", async (importOriginal) => ({
	...(await importOriginal<typeof import("node:fs")>()),
	rmSync: fsMocks.rmSync,
}));

vi.mock("node:fs/promises", () => ({
	default: fsMocks,
	...fsMocks,
}));

const execFileMock = vi.hoisted(() =>
	vi.fn((_cmd: string, _args: string[], _opts: unknown, cb: (err: Error | null) => void) => {
		cb(null);
		return { stdout: "", stderr: "" } as unknown;
	}),
);

vi.mock("node:child_process", () => ({
	execFile: execFileMock,
	spawn: vi.fn(),
}));

import { app } from "electron";
import {
	parseFfmpegDurationSeconds,
	parseFfmpegFrameRate,
	parseNativeVideoMetadataProbeOutput,
} from "../ffmpeg/metadata";
import { getExportHardwareInfo, sanitizeExportGpuInfo } from "./exportHardwareInfo";
import {
	cleanupNativeVideoExportSessions,
	type NativeVideoExportSession,
	nativeVideoExportSessions,
} from "./native-video";
import {
	buildPreparedAudioMuxOptions,
	muxExportedVideoAudioBuffer,
	parseFfmpegAudioStreamCodec,
	probeAudioStreamCodec,
} from "./nativeExportAudio";
import {
	buildNativeVideoAudioMuxArgs,
	buildPreparedSourceAudioArgs,
	canCopyAudioCodecIntoMp4,
	needsPreparedSourceAudio,
} from "./nativeExportAudioArgs";

const electronAppMock = app as unknown as {
	getGPUInfo: ReturnType<typeof vi.fn>;
};

describe("export hardware diagnostics", () => {
	it("sanitizes machine and GPU details without exposing raw device identifiers", () => {
		const hardware = sanitizeExportGpuInfo({
			machineModelName: "MacBookPro",
			machineModelVersion: "18,2",
			gpuDevice: [
				{
					active: true,
					vendorId: "0x1002",
					deviceId: 9999,
					deviceString: "AMD Radeon Pro 5500M",
				},
			],
		});

		expect(hardware).toEqual({
			machineModel: "MacBookPro 18,2",
			gpus: [
				{
					name: "AMD Radeon Pro 5500M",
					vendor: "AMD",
					active: true,
				},
			],
		});
		expect(JSON.stringify(hardware)).not.toContain("deviceId");
		expect(JSON.stringify(hardware)).not.toContain("vendorId");
	});

	it("returns system capacity and GPU acceleration status", async () => {
		electronAppMock.getGPUInfo.mockResolvedValueOnce({
			gpuDevice: [{ active: true, vendorId: 0x8086 }],
		});

		const hardware = await getExportHardwareInfo();

		expect(electronAppMock.getGPUInfo).toHaveBeenCalledWith("complete");
		expect(hardware).toMatchObject({
			platform: process.platform,
			arch: process.arch,
			gpus: [{ name: "Intel", vendor: "Intel", active: true }],
			gpuFeatures: {
				videoDecode: "enabled",
				videoEncode: "enabled",
				webgl: "enabled",
				webgpu: "enabled",
			},
		});
		expect(hardware.logicalProcessors).toBeGreaterThan(0);
		expect(hardware.totalMemoryGb).toBeGreaterThan(0);
	});
});

describe("muxExportedVideoAudioBuffer", () => {
	it("returns the muxed output path without reading the muxed file into memory", async () => {
		const videoData = new ArrayBuffer(64);
		const result = await muxExportedVideoAudioBuffer(videoData, { audioMode: "none" });

		expect(typeof result.outputPath).toBe("string");
		expect(result.outputPath.length).toBeGreaterThan(0);
		// The >2 GiB fix relies on stat-only metric collection; readFile must stay unused.
		expect(fsMocks.readFile).not.toHaveBeenCalled();
		expect(result.metrics.muxedVideoBytes).toBe(5_000_000_000);
	});

	it("preserves the input temp path when audioMode='none' (no re-mux)", async () => {
		const videoData = new ArrayBuffer(32);
		const result = await muxExportedVideoAudioBuffer(videoData, { audioMode: "none" });

		expect(result.outputPath).toMatch(/framelo-export-video-/);
	});

	it("removes the partial muxed output and the intermediate when ffmpeg fails", async () => {
		fsMocks.rm.mockClear();
		execFileMock.mockImplementationOnce((_cmd, _args, _opts, cb) => {
			cb(new Error("mux failed"));
			return { stdout: "", stderr: "" } as unknown;
		});

		await expect(
			muxExportedVideoAudioBuffer(new ArrayBuffer(32), {
				audioMode: "copy-source",
				audioSourcePath: "/tmp/source.mic.m4a",
				audioSourceCodec: "aac",
			}),
		).rejects.toThrow("mux failed");

		const removed = fsMocks.rm.mock.calls.map(([file]) => String(file));
		const partial = removed.find((file) => /framelo-export-video-.*-final\.mp4$/.test(file));
		expect(partial).toBeDefined();
		expect(removed).toContain(partial?.replace(/-final\.mp4$/, ".mp4"));
	});
});

describe("audio stream codec probing", () => {
	it("parses the first audio stream codec from ffmpeg -i output", () => {
		expect(
			parseFfmpegAudioStreamCodec(
				[
					"Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'rec.mic.m4a':",
					"  Duration: 00:01:00.02, start: 0.000000, bitrate: 97 kb/s",
					"  Stream #0:0[0x1](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, mono, fltp, 96 kb/s (default)",
				].join("\n"),
			),
		).toBe("aac (LC) (mp4a / 0x6134706D)");
		expect(
			parseFfmpegAudioStreamCodec(
				"  Stream #0:0: Video: h264 (High), yuv420p, 1920x1080\n  Stream #0:1(eng): Audio: opus, 48000 Hz, stereo, fltp",
			),
		).toBe("opus");
		expect(
			parseFfmpegAudioStreamCodec("  Stream #0:0: Video: h264 (High), yuv420p"),
		).toBeNull();
	});

	it("reads a long line that repeats `Stream #` without backtracking", () => {
		const line = "Stream #0:0 ".repeat(50_000);
		const startedAt = performance.now();
		expect(parseFfmpegAudioStreamCodec(line)).toBeNull();
		expect(parseFfmpegAudioStreamCodec(`${line}: Audio: aac, 48000 Hz`)).toBe("aac");
		expect(performance.now() - startedAt).toBeLessThan(500);
	});

	it("reads the codec from ffmpeg's stderr even though ffmpeg -i exits non-zero", async () => {
		execFileMock.mockImplementationOnce(
			(_cmd: string, _args: string[], _opts: unknown, cb: (err: Error | null) => void) => {
				const error = Object.assign(
					new Error("At least one output file must be specified"),
					{
						stdout: "",
						stderr: "  Stream #0:0[0x1](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s",
					},
				);
				cb(error);
				return {} as unknown;
			},
		);

		await expect(probeAudioStreamCodec("ffmpeg", "rec.system.m4a")).resolves.toBe(
			"aac (LC) (mp4a / 0x6134706D)",
		);
		expect(canCopyAudioCodecIntoMp4("aac (LC) (mp4a / 0x6134706D)")).toBe(true);
	});
});

describe("prepared export audio", () => {
	it("stream-copies AAC prepared during rendering and keeps the output duration", () => {
		const options = buildPreparedAudioMuxOptions(
			{ audioPath: "/tmp/framelo-export-audio-1-prepared.m4a", metrics: {} },
			{
				audioMode: "edited-track",
				editedTrackStrategy: "offline-render-fallback",
				outputDurationSec: 42.5,
				usePreparedAudio: true,
			},
		);
		const args = buildNativeVideoAudioMuxArgs(
			"video.mp4",
			options.audioSourcePath ?? "",
			"out.mp4",
			options,
		);

		expect(options.audioSourcePath).toBe("/tmp/framelo-export-audio-1-prepared.m4a");
		expect(args).toEqual(
			expect.arrayContaining(["-c:v", "copy", "-c:a", "copy", "-t", "42.500"]),
		);
		expect(args).not.toContain("aac");
		expect(args).not.toContain("-filter_complex");
	});
});

describe("prepared source audio", () => {
	it("prepares audio early only when the finalize mux would filter or re-encode it", () => {
		expect(
			needsPreparedSourceAudio({
				audioMode: "copy-source",
				audioSourcePath: "/rec.mp4",
				audioSourceCodec: "mp4a.40.2",
			}),
		).toBe(false);
		expect(
			needsPreparedSourceAudio({
				audioMode: "copy-source",
				audioSourcePath: "/rec.mic.wav",
				audioSourceCodec: "pcm_s16le",
			}),
		).toBe(true);
		expect(
			needsPreparedSourceAudio({
				audioMode: "trim-source",
				audioSourcePath: "/rec.mp4",
				audioSourceCodec: "mp4a.40.2",
				trimSegments: [{ startMs: 0, endMs: 1000 }],
			}),
		).toBe(true);
		expect(
			needsPreparedSourceAudio({
				audioMode: "edited-track",
				editedTrackStrategy: "filtergraph-fast-path",
				audioSourcePath: "/rec.mp4",
			}),
		).toBe(true);
		expect(
			needsPreparedSourceAudio({
				audioMode: "edited-track",
				editedTrackStrategy: "offline-render-fallback",
			}),
		).toBe(false);
		expect(needsPreparedSourceAudio({ audioMode: "none" })).toBe(false);
		expect(needsPreparedSourceAudio({ audioMode: "trim-source", audioSourcePath: null })).toBe(
			false,
		);
	});

	it("builds the trimmed AAC track from the source with the mux filter and encoder settings", () => {
		const args = buildPreparedSourceAudioArgs(
			{
				audioMode: "trim-source",
				audioSourcePath: "/rec.mp4",
				audioSourceCodec: "mp4a.40.2",
				trimSegments: [
					{ startMs: 1000, endMs: 4000 },
					{ startMs: 6000, endMs: 9000 },
				],
				outputDurationSec: 6,
			},
			"/tmp/prepared.m4a",
		);
		const filter = args[args.indexOf("-filter_complex") + 1];

		expect(args.slice(0, 6)).toEqual([
			"-y",
			"-hide_banner",
			"-loglevel",
			"error",
			"-i",
			"/rec.mp4",
		]);
		expect(filter).toContain("[0:a]atrim=start=1.000:end=4.000");
		expect(filter).toContain("concat=n=2:v=0:a=1[aout]");
		expect(filter).not.toContain("[1:a]");
		expect(args).toEqual(
			expect.arrayContaining([
				"-map",
				"[aout]",
				"-vn",
				"-c:a",
				"aac",
				"-b:a",
				"192k",
				"-t",
				"6.000",
			]),
		);
		expect(args.at(-1)).toBe("/tmp/prepared.m4a");
	});

	it("transcodes non-MP4 source audio without a filter", () => {
		const args = buildPreparedSourceAudioArgs(
			{
				audioMode: "copy-source",
				audioSourcePath: "/rec.mic.wav",
				audioSourceCodec: "pcm_s16le",
				outputDurationSec: 12.5,
			},
			"/tmp/prepared.m4a",
		);

		expect(args).not.toContain("-filter_complex");
		expect(args).toEqual(
			expect.arrayContaining(["-map", "0:a:0", "-c:a", "aac", "-t", "12.500"]),
		);
	});

	it("pads and trims speed-mapped source audio to the output duration", () => {
		const args = buildPreparedSourceAudioArgs(
			{
				audioMode: "edited-track",
				editedTrackStrategy: "filtergraph-fast-path",
				audioSourcePath: "/rec.mp4",
				audioSourceSampleRate: 48000,
				editedTrackSegments: [{ startMs: 0, endMs: 2000, speed: 2 }],
				outputDurationSec: 1,
			},
			"/tmp/prepared.m4a",
		);
		const filter = args[args.indexOf("-filter_complex") + 1];

		expect(filter).toContain("[0:a]atrim=start=0.000:end=2.000");
		expect(filter).toContain("apad,atrim=duration=1.000,asetpts=PTS-STARTPTS[aout_sync]");
		expect(args).toEqual(expect.arrayContaining(["-map", "[aout_sync]", "-t", "1.000"]));
	});
});

describe("buildNativeVideoAudioMuxArgs", () => {
	it("stream-copies source audio and preserves the requested video duration", () => {
		const args = buildNativeVideoAudioMuxArgs("video.mp4", "source.mp4", "out.mp4", {
			audioMode: "copy-source",
			audioSourceCodec: "aac (LC) (mp4a / 0x6134706D)",
			outputDurationSec: 60,
		});

		expect(args).toEqual(
			expect.arrayContaining([
				"-map",
				"0:v:0",
				"-map",
				"1:a:0",
				"-c:v",
				"copy",
				"-c:a",
				"copy",
				"-t",
				"60.000",
			]),
		);
		expect(args).not.toContain("-shortest");
	});

	it("does not shorten copy-source muxes when no explicit duration is available", () => {
		const args = buildNativeVideoAudioMuxArgs("video.mp4", "source.mp4", "out.mp4", {
			audioMode: "copy-source",
			audioSourceCodec: "aac",
		});

		expect(args).toEqual(expect.arrayContaining(["-c:a", "copy"]));
		expect(args).not.toContain("-shortest");
	});

	it("transcodes WebM/Opus source audio when muxing into MP4", () => {
		const args = buildNativeVideoAudioMuxArgs("video.mp4", "source.webm", "out.mp4", {
			audioMode: "copy-source",
			audioSourceCodec: "opus",
			outputDurationSec: 60,
		});

		expect(args).toEqual(expect.arrayContaining(["-c:a", "aac", "-b:a", "192k"]));
		expect(args.join(";")).not.toContain("-c:a;copy");
	});

	it("transcodes unknown source audio instead of copying unsafe codecs into MP4", () => {
		const args = buildNativeVideoAudioMuxArgs("video.mp4", "source.wav", "out.mp4", {
			audioMode: "copy-source",
			outputDurationSec: 60,
		});

		expect(args).toEqual(expect.arrayContaining(["-c:a", "aac", "-b:a", "192k"]));
		expect(args.join(";")).not.toContain("-c:a;copy");
	});

	it("keeps filtered audio on the AAC encode path", () => {
		const args = buildNativeVideoAudioMuxArgs("video.mp4", "source.mp4", "out.mp4", {
			audioMode: "trim-source",
			trimSegments: [{ startMs: 0, endMs: 1_000 }],
			outputDurationSec: 1,
		});

		expect(args).toEqual(expect.arrayContaining(["-filter_complex"]));
		expect(args).toEqual(expect.arrayContaining(["-c:a", "aac", "-b:a", "192k"]));
	});

	it("pads and trims edited-track filtergraph audio to the expected duration", () => {
		const args = buildNativeVideoAudioMuxArgs("video.mp4", "source.mp4", "out.mp4", {
			audioMode: "edited-track",
			editedTrackStrategy: "filtergraph-fast-path",
			audioSourceSampleRate: 48_000,
			editedTrackSegments: [{ startMs: 0, endMs: 4_000, speed: 0.5 }],
			outputDurationSec: 8,
		});

		expect(args).toEqual(expect.arrayContaining(["-map", "[aout_sync]"]));
		expect(args.join(";")).toContain(
			"[aout]apad,atrim=duration=8.000,asetpts=PTS-STARTPTS[aout_sync]",
		);
	});
});

describe("canCopyAudioCodecIntoMp4", () => {
	it("allows common MP4-compatible audio codecs", () => {
		expect(canCopyAudioCodecIntoMp4("aac (LC) (mp4a / 0x6134706D)")).toBe(true);
		expect(canCopyAudioCodecIntoMp4("mp3")).toBe(true);
	});

	it("blocks Opus so native exports transcode it to AAC for MP4", () => {
		expect(canCopyAudioCodecIntoMp4("opus")).toBe(false);
	});

	it("blocks unknown codecs so sidecar WAV/PCM audio is encoded for MP4", () => {
		expect(canCopyAudioCodecIntoMp4(undefined)).toBe(false);
		expect(canCopyAudioCodecIntoMp4("")).toBe(false);
	});
});

describe("parseNativeVideoMetadataProbeOutput", () => {
	it("parses FFmpeg input metadata with video and audio streams", () => {
		const metadata = parseNativeVideoMetadataProbeOutput(`
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'recording.mp4':
  Metadata:
    major_brand     : isom
  Duration: 00:06:04.25, start: 0.000000, bitrate: 3938 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 1920x1080, 3720 kb/s, 46.05 fps, 60 tbr, 90k tbn (default)
  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 192 kb/s (default)
`);

		expect(metadata).toEqual({
			width: 1920,
			height: 1080,
			duration: 364.25,
			mediaStartTime: 0,
			streamStartTime: 0,
			streamDuration: 364.25,
			frameRate: 46.05,
			codec: "h264 (High) (avc1 / 0x31637661)",
			hasAudio: true,
			audioCodec: "aac (LC) (mp4a / 0x6134706D)",
			audioSampleRate: 48000,
		});
	});

	it("parses video-only metadata and falls back to tbr when fps is absent", () => {
		const metadata = parseNativeVideoMetadataProbeOutput(`
Input #0, matroska,webm, from 'recording.webm':
  Duration: 00:00:10.50, start: 0.023000, bitrate: 1000 kb/s
  Stream #0:0: Video: vp9, yuv420p, 1280x720, 30 tbr, 1k tbn
`);

		expect(metadata).toEqual({
			width: 1280,
			height: 720,
			duration: 10.5,
			mediaStartTime: 0.023,
			streamStartTime: 0.023,
			streamDuration: 10.5,
			frameRate: 30,
			codec: "vp9",
			hasAudio: false,
			audioCodec: undefined,
			audioSampleRate: undefined,
		});
	});

	it("rejects output without usable video metadata", () => {
		expect(parseNativeVideoMetadataProbeOutput("Duration: N/A")).toBeNull();
		expect(parseNativeVideoMetadataProbeOutput("not a media file")).toBeNull();
	});
});

describe("parseFfmpegDurationSeconds", () => {
	it("parses HH:MM:SS timestamps", () => {
		expect(parseFfmpegDurationSeconds("01:02:03.5")).toBe(3723.5);
		expect(parseFfmpegDurationSeconds("bad")).toBeNull();
	});
});

describe("parseFfmpegFrameRate", () => {
	it("prefers fps and falls back to tbr", () => {
		expect(parseFfmpegFrameRate("Video: h264, 1920x1080, 59.94 fps, 60 tbr")).toBe(59.94);
		expect(parseFfmpegFrameRate("Video: h264, 1920x1080, 30 tbr")).toBe(30);
		expect(parseFfmpegFrameRate("Video: h264")).toBeNull();
	});
});

describe("cleanupNativeVideoExportSessions", () => {
	function makeNativeVideoSession(outputPath: string): NativeVideoExportSession {
		const kill = vi.fn();
		const destroy = vi.fn();
		return {
			ffmpegProcess: {
				stdin: { destroyed: false, destroy },
				kill,
			},
			outputPath,
			inputByteSize: 0,
			inputMode: "rawvideo",
			maxQueuedWriteBytes: 0,
			stderrOutput: "",
			encoderName: "libx264",
			processError: null,
			stdinError: null,
			terminating: false,
			writeSequence: Promise.resolve(),
			completionPromise: Promise.resolve(),
			sender: null,
			pendingWriteRequestIds: new Set(),
		} as unknown as NativeVideoExportSession;
	}

	function resetSessionMaps() {
		nativeVideoExportSessions.clear();
		fsMocks.rmSync.mockClear();
	}

	it("unlinks the encoder intermediate and its mux sidecar for each streamed session", async () => {
		resetSessionMaps();
		nativeVideoExportSessions.set(
			"s-alpha",
			makeNativeVideoSession("/tmp/framelo-export-alpha.mp4"),
		);
		nativeVideoExportSessions.set(
			"s-beta",
			makeNativeVideoSession("/tmp/framelo-export-beta.mp4"),
		);

		cleanupNativeVideoExportSessions();

		expect(nativeVideoExportSessions.size).toBe(0);
		const rmPaths = fsMocks.rmSync.mock.calls.map(([path]) => path);
		expect(rmPaths).toContain("/tmp/framelo-export-alpha.mp4");
		expect(rmPaths).toContain("/tmp/framelo-export-alpha-final.mp4");
		expect(rmPaths).toContain("/tmp/framelo-export-beta.mp4");
		expect(rmPaths).toContain("/tmp/framelo-export-beta-final.mp4");
	});
});
