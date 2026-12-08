import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ExecFileCallback = (
	error: Error | null,
	stdout?: string | Buffer,
	stderr?: string | Buffer,
) => void;

describe("getCompanionAudioFallbackPaths", () => {
	let tempRoot: string;
	let appDataPath: string;
	let userDataPath: string;
	let tempPath: string;
	let appPath: string;
	let execFileMock: ReturnType<typeof vi.fn>;

	beforeEach(async () => {
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-companion-audio-"));
		appDataPath = path.join(tempRoot, "AppData");
		userDataPath = path.join(tempRoot, "UserData");
		tempPath = path.join(tempRoot, "Temp");
		appPath = path.join(tempRoot, "App");
		await Promise.all(
			[appDataPath, userDataPath, tempPath, appPath].map((dirPath) =>
				fs.mkdir(dirPath, { recursive: true }),
			),
		);
		execFileMock = vi.fn(
			(
				_file: string,
				_args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => {
				callback(null, "", "");
			},
		);

		// Node's execFile has a custom promisifier returning both output streams.
		// A plain mocked function otherwise resolves only stdout and hides stderr.
		Object.defineProperty(execFileMock, promisify.custom, {
			value: (...args: unknown[]) =>
				new Promise((resolve, reject) => {
					execFileMock(...args, (error: Error | null, stdout = "", stderr = "") => {
						if (error) reject(error);
						else resolve({ stdout, stderr });
					});
				}),
		});

		vi.resetModules();
		vi.doMock("electron", () => ({
			app: {
				isPackaged: false,
				getAppPath: () => appPath,
				getPath: (name: string) => {
					if (name === "appData") return appDataPath;
					if (name === "userData") return userDataPath;
					if (name === "temp") return tempPath;
					return tempRoot;
				},
				setPath: () => undefined,
			},
		}));
		vi.doMock("node:child_process", () => ({
			execFile: execFileMock,
		}));
		vi.doMock("../ffmpeg/binary", () => ({
			getFfmpegBinaryPath: () => "ffmpeg",
			getFfprobeBinaryPath: () => "ffprobe",
		}));
	});

	afterEach(async () => {
		vi.resetModules();
		vi.doUnmock("electron");
		vi.doUnmock("node:child_process");
		vi.doUnmock("../ffmpeg/binary");
		if (tempRoot) {
			await fs.rm(tempRoot, { recursive: true, force: true });
		}
	});

	it.each([
		["-inf", "48000", false, true],
		["-75.0", "48000", false, false],
		["-110.0", "48000", false, false],
		["-inf", "0", false, false],
		["-inf", "48000", true, false],
	])("classifies peak %s with %s samples (probe failed=%s)", async (peak, samples, failed, silent) => {
		execFileMock.mockImplementation(
			(_file: string, _args: string[], _options: unknown, callback: ExecFileCallback) => {
				const stderr = `Overall\nPeak level dB: ${peak}\nNumber of samples: ${samples}\n`;
				callback(
					failed ? Object.assign(new Error("decoder interrupted"), { stderr }) : null,
					"",
					stderr,
				);
			},
		);
		const { isCompanionAudioSilent } = await import("./companionAudio");
		expect(await isCompanionAudioSilent("fixture.m4a")).toBe(silent);
	});

	it("keeps an audio file when probe output cannot establish silence", async () => {
		const { isCompanionAudioSilent } = await import("./companionAudio");
		expect(await isCompanionAudioSilent("fixture.m4a")).toBe(false);
	});

	it("reports a silent browser mic once and preserves the system sidecar", async () => {
		const videoPath = path.join(tempRoot, "recording.mp4");
		const systemPath = path.join(tempRoot, "recording.system.m4a");
		const micPath = path.join(tempRoot, "recording.mic.wav");
		await Promise.all([videoPath, systemPath, micPath].map((p) => fs.writeFile(p, "fixture")));
		execFileMock.mockImplementation(
			(_file: string, args: string[], _options: unknown, callback: ExecFileCallback) => {
				callback(
					null,
					"",
					args.includes("-af")
						? "Overall\nPeak level dB: -inf\nNumber of samples: 48000"
						: "Stream #0:1: Audio: aac",
				);
			},
		);
		const { getCompanionAudioFallbackInfo } = await import("./companionAudio");
		expect(await getCompanionAudioFallbackInfo(videoPath)).toEqual({
			paths: [systemPath],
			startDelayMsByPath: {},
			silentPaths: [micPath],
		});
		expect(execFileMock.mock.calls.filter(([, args]) => args.includes("-af"))).toHaveLength(1);
	});

	it("returns companion audio files directly when the video has no embedded audio", async () => {
		const videoPath = path.join(tempRoot, "recording.mp4");
		const systemPath = path.join(tempRoot, "recording.system.wav");
		const micPath = path.join(tempRoot, "recording.mic.wav");

		await Promise.all([
			fs.writeFile(videoPath, "video"),
			fs.writeFile(systemPath, "system"),
			fs.writeFile(micPath, "mic"),
		]);

		execFileMock.mockImplementation(
			(
				_file: string,
				_args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => {
				const error = new Error("ffmpeg probe failed") as Error & { stderr?: string };
				error.stderr = "Stream #0:0: Video: h264";
				callback(error, "", error.stderr);
			},
		);

		const { getCompanionAudioFallbackPaths } = await import("./companionAudio");

		await expect(getCompanionAudioFallbackPaths(videoPath)).resolves.toEqual([
			systemPath,
			micPath,
		]);
	});

	it.each([
		true,
		false,
	])("pairs mac system audio with a browser microphone (embedded audio: %s)", async (embeddedAudio) => {
		const videoPath = path.join(tempRoot, "recording.mp4");
		const systemPath = path.join(tempRoot, "recording.system.m4a");
		const micPath = path.join(tempRoot, "recording.mic.wav");
		await Promise.all([
			fs.writeFile(videoPath, "video"),
			fs.writeFile(systemPath, "system"),
			fs.writeFile(micPath, "mic"),
			fs.writeFile(`${micPath}.json`, JSON.stringify({ startDelayMs: 125 })),
		]);
		execFileMock.mockImplementation(
			(
				_file: string,
				_args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => {
				const stderr = embeddedAudio
					? "Stream #0:1: Audio: aac"
					: "Stream #0:0: Video: h264";
				callback(Object.assign(new Error("probe output"), { stderr }), "", stderr);
			},
		);
		const { getCompanionAudioFallbackInfo } = await import("./companionAudio");
		await expect(getCompanionAudioFallbackInfo(videoPath)).resolves.toEqual({
			paths: [systemPath, micPath],
			startDelayMsByPath: { [micPath]: 125 },
		});
	});

	it("keeps embedded system audio alongside a browser mic when its system sidecar is missing", async () => {
		const videoPath = path.join(tempRoot, "recording.mp4");
		const micPath = path.join(tempRoot, "recording.mic.wav");
		await Promise.all([fs.writeFile(videoPath, "video"), fs.writeFile(micPath, "mic")]);
		execFileMock.mockImplementation(
			(
				_file: string,
				_args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => {
				const stderr = "Stream #0:1: Audio: aac";
				callback(Object.assign(new Error("probe output"), { stderr }), "", stderr);
			},
		);
		const { getCompanionAudioFallbackPaths } = await import("./companionAudio");
		await expect(getCompanionAudioFallbackPaths(videoPath)).resolves.toEqual([
			videoPath,
			micPath,
		]);
	});

	it("keeps the embedded source audio and adds the mic companion when both are present", async () => {
		const videoPath = path.join(tempRoot, "recording.mp4");
		const systemPath = path.join(tempRoot, "recording.system.wav");
		const micPath = path.join(tempRoot, "recording.mic.wav");

		await Promise.all([
			fs.writeFile(videoPath, "video"),
			fs.writeFile(systemPath, "system"),
			fs.writeFile(micPath, "mic"),
		]);

		execFileMock.mockImplementation(
			(
				_file: string,
				_args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => {
				const error = new Error("ffmpeg probe found embedded audio") as Error & {
					stderr?: string;
				};
				error.stderr = "Stream #0:1: Audio: aac";
				callback(error, "", error.stderr);
			},
		);

		const { getCompanionAudioFallbackPaths } = await import("./companionAudio");

		await expect(getCompanionAudioFallbackPaths(videoPath)).resolves.toEqual([
			videoPath,
			micPath,
		]);
	});

	it("returns both mac sidecars instead of the video when a system sidecar exists", async () => {
		const videoPath = path.join(tempRoot, "recording.mp4");
		const systemPath = path.join(tempRoot, "recording.system.m4a");
		const micPath = path.join(tempRoot, "recording.mic.m4a");

		await Promise.all([
			fs.writeFile(videoPath, "video"),
			fs.writeFile(systemPath, "system"),
			fs.writeFile(micPath, "mic"),
		]);

		execFileMock.mockImplementation(
			(
				_file: string,
				_args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => {
				const error = new Error("ffmpeg probe found embedded audio") as Error & {
					stderr?: string;
				};
				error.stderr = "Stream #0:1: Audio: aac";
				callback(error, "", error.stderr);
			},
		);

		const { getCompanionAudioFallbackPaths } = await import("./companionAudio");

		// The inline mp4 track holds system audio only, so returning [videoPath]
		// here silently dropped the microphone.
		await expect(getCompanionAudioFallbackPaths(videoPath)).resolves.toEqual([
			systemPath,
			micPath,
		]);
	});

	it("prefers the mac mic companion alone when embedded audio already exists and no system sidecar is present", async () => {
		const videoPath = path.join(tempRoot, "recording.mp4");
		const micPath = path.join(tempRoot, "recording.mic.m4a");

		await Promise.all([fs.writeFile(videoPath, "video"), fs.writeFile(micPath, "mic")]);

		execFileMock.mockImplementation(
			(
				_file: string,
				_args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => {
				const error = new Error("ffmpeg probe found embedded audio") as Error & {
					stderr?: string;
				};
				error.stderr = "Stream #0:1: Audio: aac";
				callback(error, "", error.stderr);
			},
		);

		const { getCompanionAudioFallbackPaths } = await import("./companionAudio");

		await expect(getCompanionAudioFallbackPaths(videoPath)).resolves.toEqual([micPath]);
	});

	it("loads saved sidecar timing metadata alongside companion audio paths", async () => {
		const videoPath = path.join(tempRoot, "recording.mp4");
		const micPath = path.join(tempRoot, "recording.mic.webm");

		await Promise.all([
			fs.writeFile(videoPath, "video"),
			fs.writeFile(micPath, "mic"),
			fs.writeFile(`${micPath}.json`, `\ufeff${JSON.stringify({ startDelayMs: 2750 })}`),
		]);

		execFileMock.mockImplementation(
			(
				_file: string,
				_args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => {
				const error = new Error("ffmpeg probe failed") as Error & { stderr?: string };
				error.stderr = "Stream #0:0: Video: h264";
				callback(error, "", error.stderr);
			},
		);

		const { getCompanionAudioFallbackInfo } = await import("./companionAudio");

		await expect(getCompanionAudioFallbackInfo(videoPath)).resolves.toEqual({
			paths: [micPath],
			startDelayMsByPath: {
				[micPath]: 2750,
			},
		});
	});

	it("scales audio mux timeout for long recordings", async () => {
		const { getRecordingAudioMuxTimeoutMs } = await import("./mediaProbe");

		expect(getRecordingAudioMuxTimeoutMs(0)).toBe(5 * 60 * 1000);
		expect(getRecordingAudioMuxTimeoutMs(29 * 60 + 29.41)).toBeGreaterThan(120000);
		expect(getRecordingAudioMuxTimeoutMs(29 * 60 + 29.41)).toBeCloseTo(
			(29 * 60 + 29.41) * 1000 + 60 * 1000,
			0,
		);
	});

	it("uses video stream frames when container duration is misleading", async () => {
		const { parseFfprobeVideoStreamDuration } = await import("./mediaProbe");

		expect(
			parseFfprobeVideoStreamDuration(
				JSON.stringify({
					streams: [
						{
							duration: "18.000000",
							nb_read_frames: "540",
							avg_frame_rate: "30/1",
						},
					],
				}),
			),
		).toEqual({
			durationSeconds: 18,
			frameCount: 540,
			frameRate: 30,
		});
	});

	it("derives video stream duration from frame count when stream duration is absent", async () => {
		const { parseFfprobeVideoStreamDuration } = await import("./mediaProbe");

		expect(
			parseFfprobeVideoStreamDuration(
				JSON.stringify({
					streams: [
						{
							nb_read_frames: "540",
							avg_frame_rate: "30/1",
						},
					],
				}),
			),
		).toEqual({
			durationSeconds: 18,
			frameCount: 540,
			frameRate: 30,
		});
	});

	it("writes a recording diagnostics sidecar with stream and audio probes", async () => {
		const videoPath = path.join(tempRoot, "recording-123.mp4");
		const micPath = path.join(tempRoot, "recording-123.mic.wav");
		await Promise.all([
			fs.writeFile(videoPath, "video"),
			fs.writeFile(micPath, "mic"),
			fs.writeFile(`${micPath}.json`, JSON.stringify({ startDelayMs: 125 })),
		]);

		execFileMock.mockImplementation(
			(
				file: string,
				args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => {
				if (file === "ffprobe" || args.includes("-of")) {
					callback(
						null,
						JSON.stringify({
							streams: [
								{
									duration: "18.000000",
									nb_read_frames: "540",
									avg_frame_rate: "30/1",
								},
							],
						}),
						"",
					);
					return;
				}

				const error = new Error("ffmpeg probe") as Error & { stderr?: string };
				error.stderr = "Duration: 00:00:18.00, start: 0.000000";
				callback(error, "", error.stderr);
			},
		);

		const { getRecordingDiagnosticsPath, writeRecordingDiagnosticsSnapshot } = await import(
			"./diagnostics"
		);

		const diagnosticsPath = await writeRecordingDiagnosticsSnapshot(videoPath, {
			backend: "browser-store",
			phase: "mic-sidecar",
			expectedDurationMs: 60_000,
			outputPath: videoPath,
			microphonePath: micPath,
			details: {
				hasMicrophone: true,
			},
		});
		const diagnostics = JSON.parse(await fs.readFile(diagnosticsPath, "utf8"));

		expect(diagnosticsPath).toBe(getRecordingDiagnosticsPath(videoPath));
		expect(diagnostics.events).toHaveLength(1);
		expect(diagnostics.latest.expectedDurationMs).toBe(60_000);
		expect(diagnostics.latest.media.video.stream).toEqual({
			durationSeconds: 18,
			frameCount: 540,
			frameRate: 30,
		});
		expect(diagnostics.latest.media.microphone).toMatchObject({
			path: micPath,
			exists: true,
			containerDurationSeconds: 18,
			startDelayMs: 125,
		});
	});

	it("ignores invalid sidecar timing metadata values", async () => {
		const micPath = path.join(tempRoot, "recording.mic.wav");
		await Promise.all([
			fs.writeFile(micPath, "mic"),
			fs.writeFile(`${micPath}.json`, JSON.stringify({ startDelayMs: -250 })),
		]);

		const { getCompanionAudioStartDelayMs } = await import("./companionAudio");

		await expect(getCompanionAudioStartDelayMs(micPath)).resolves.toBeNull();
	});

	it("classifies wall-clock mic chunk gaps covered by pause intervals", async () => {
		const { summarizeMicrophoneChunkTiming } = await import("./diagnostics");

		expect(
			summarizeMicrophoneChunkTiming(
				[
					{
						index: 0,
						size: 1024,
						elapsedMs: 250,
						deltaMs: null,
						recordedElapsedMs: 250,
						recordedDeltaMs: null,
					},
					{
						index: 1,
						size: 1024,
						elapsedMs: 8250,
						deltaMs: 8000,
						recordedElapsedMs: 500,
						recordedDeltaMs: 250,
					},
				],
				[{ startElapsedMs: 250, endElapsedMs: 8250, durationMs: 7750 }],
				250,
			),
		).toMatchObject({
			status: "pause-accounted",
			wallClockGapCount: 1,
			recordedGapCount: 0,
			pausedDurationMs: 7750,
		});
	});

	it("flags recorded mic chunk gaps that remain after pause accounting", async () => {
		const { summarizeMicrophoneChunkTiming } = await import("./diagnostics");

		expect(
			summarizeMicrophoneChunkTiming(
				[
					{
						index: 0,
						size: 1024,
						elapsedMs: 250,
						deltaMs: null,
						recordedElapsedMs: 250,
						recordedDeltaMs: null,
					},
					{
						index: 1,
						size: 1024,
						elapsedMs: 2500,
						deltaMs: 2250,
						recordedElapsedMs: 2500,
						recordedDeltaMs: 2250,
					},
				],
				[],
				250,
			),
		).toMatchObject({
			status: "needs-review",
			wallClockGapCount: 1,
			recordedGapCount: 1,
		});
	});

	it("rejects tiny MP4 container-only outputs before they reach the editor", async () => {
		const videoPath = path.join(tempRoot, "recording-123.mp4");
		await fs.writeFile(videoPath, Buffer.alloc(261));

		const { validateRecordedVideo } = await import("./videoValidation");

		await expect(validateRecordedVideo(videoPath)).rejects.toThrow(
			"Recorded output is too small to contain playable video",
		);
	});

	function box(type: string, ...children: Buffer[]) {
		const body = Buffer.concat(children);
		const header = Buffer.alloc(8);
		header.writeUInt32BE(body.length + 8, 0);
		header.write(type, 4, "latin1");
		return Buffer.concat([header, body]);
	}

	function movieHeader(timescale: number, duration: number) {
		const body = Buffer.alloc(100);
		body.writeUInt32BE(timescale, 12);
		body.writeUInt32BE(duration, 16);
		return box("mvhd", body);
	}

	function handler(type: string) {
		const body = Buffer.alloc(25);
		body.write(type, 8, "latin1");
		return box("hdlr", body);
	}

	const mediaData = box("mdat", Buffer.alloc(4096, 1));

	it("validates a finalized recording from its movie header without running ffmpeg", async () => {
		const videoPath = path.join(tempRoot, "recording-123.mp4");
		const movie = box(
			"moov",
			movieHeader(600, 1500),
			box("trak", box("mdia", handler("soun"))),
			box("trak", box("mdia", handler("vide"))),
		);
		await fs.writeFile(
			videoPath,
			Buffer.concat([box("ftyp", Buffer.alloc(16)), mediaData, movie]),
		);

		const { readMovieHeader, validateFinalizedRecording } = await import("./videoValidation");

		await expect(readMovieHeader(videoPath)).resolves.toEqual({
			durationSeconds: 2.5,
			hasVideoTrack: true,
		});
		await expect(validateFinalizedRecording(videoPath)).resolves.toMatchObject({
			durationSeconds: 2.5,
		});
		expect(execFileMock).not.toHaveBeenCalled();
	});

	/** A native recording as the capture helper writes it, with its iTunes-style comment. */
	function nativeRecording(comment: string | null) {
		const data = Buffer.concat([Buffer.alloc(8), Buffer.from(comment ?? "", "utf8")]);
		const userData = comment
			? box(
					"udta",
					box(
						"meta",
						Buffer.alloc(4),
						handler("mdir"),
						box("ilst", box("©cmt", box("data", data))),
					),
				)
			: Buffer.alloc(0);
		return Buffer.concat([
			box("ftyp", Buffer.alloc(16)),
			mediaData,
			box(
				"moov",
				movieHeader(600, 1500),
				box("trak", box("mdia", handler("soun"))),
				box("trak", box("mdia", handler("vide"))),
				userData,
			),
		]);
	}

	it("reports a native mic-only recording's own track as its microphone, without ffmpeg", async () => {
		const videoPath = path.join(tempRoot, "recording-1.mp4");
		await fs.writeFile(videoPath, nativeRecording("framelo:inline-audio=microphone"));

		const { getCompanionAudioFallbackInfo } = await import("./companionAudio");

		await expect(getCompanionAudioFallbackInfo(videoPath)).resolves.toEqual({
			paths: [],
			startDelayMsByPath: {},
			embeddedMicrophone: true,
		});
		expect(execFileMock).not.toHaveBeenCalled();
	});

	it("keeps other recordings without companions exactly as before", async () => {
		const plainPath = path.join(tempRoot, "recording-2.mp4");
		const commentedPath = path.join(tempRoot, "imported.mp4");
		await fs.writeFile(plainPath, nativeRecording(null));
		await fs.writeFile(commentedPath, nativeRecording("my holiday video"));

		const { getCompanionAudioFallbackInfo } = await import("./companionAudio");

		for (const videoPath of [plainPath, commentedPath]) {
			await expect(getCompanionAudioFallbackInfo(videoPath)).resolves.toEqual({
				paths: [],
				startDelayMsByPath: {},
			});
		}
		expect(execFileMock).not.toHaveBeenCalled();
	});

	it("leaves the comment unread when the recording has audio companions", async () => {
		const videoPath = path.join(tempRoot, "recording-3.mp4");
		const systemPath = path.join(tempRoot, "recording-3.system.m4a");
		const micPath = path.join(tempRoot, "recording-3.mic.m4a");
		await fs.writeFile(videoPath, nativeRecording("framelo:inline-audio=microphone"));
		await Promise.all([fs.writeFile(systemPath, "system"), fs.writeFile(micPath, "mic")]);
		execFileMock.mockImplementation(
			(_file: string, _args: string[], _options: unknown, callback: ExecFileCallback) => {
				callback(null, "", "Stream #0:1: Audio: aac");
			},
		);

		const { getCompanionAudioFallbackInfo } = await import("./companionAudio");
		const info = await getCompanionAudioFallbackInfo(videoPath);

		expect(info.paths).toEqual([systemPath, micPath]);
		expect(info.embeddedMicrophone).toBeUndefined();
	});

	it("falls back to decoding when the movie header is missing or has no video", async () => {
		const truncatedPath = path.join(tempRoot, "recording-truncated.mp4");
		await fs.writeFile(
			truncatedPath,
			Buffer.concat([box("ftyp", Buffer.alloc(16)), mediaData]),
		);
		const audioOnlyPath = path.join(tempRoot, "recording-audio.mp4");
		await fs.writeFile(
			audioOnlyPath,
			Buffer.concat([mediaData, box("moov", movieHeader(600, 600), handler("soun"))]),
		);
		execFileMock.mockImplementation(
			(_file: string, _args: string[], _options: unknown, callback: ExecFileCallback) =>
				callback(new Error("decode failed")),
		);

		const { readMovieHeader, validateFinalizedRecording } = await import("./videoValidation");

		await expect(readMovieHeader(truncatedPath)).resolves.toBeNull();
		await expect(validateFinalizedRecording(truncatedPath)).rejects.toThrow();
		await expect(validateFinalizedRecording(audioOnlyPath)).rejects.toThrow();
		expect(execFileMock).toHaveBeenCalledTimes(2);
	});

	it("reports an FFmpeg that cannot start instead of blaming the recording", async () => {
		const videoPath = path.join(tempRoot, "recording-123.webm");
		await fs.writeFile(videoPath, Buffer.alloc(4096));
		execFileMock.mockImplementation(
			(
				_file: string,
				_args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => {
				const error = new Error("spawn ffmpeg EACCES") as NodeJS.ErrnoException;
				error.code = "EACCES";
				error.syscall = "spawn ffmpeg";
				callback(error);
			},
		);

		const { validateRecordedVideo } = await import("./videoValidation");

		await expect(validateRecordedVideo(videoPath)).rejects.toThrow(
			"FFmpeg could not start (EACCES): ffmpeg",
		);
	});

	it("reports an FFmpeg that was stopped by a signal", async () => {
		const videoPath = path.join(tempRoot, "recording-123.webm");
		await fs.writeFile(videoPath, Buffer.alloc(4096));
		execFileMock.mockImplementation(
			(
				_file: string,
				_args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => {
				const error = new Error("Command failed") as Error & {
					signal?: string;
					stderr?: string;
				};
				error.signal = "SIGSEGV";
				error.stderr = "";
				callback(error, "", "");
			},
		);

		const { validateRecordedVideo } = await import("./videoValidation");

		await expect(validateRecordedVideo(videoPath)).rejects.toThrow(
			"FFmpeg was stopped by SIGSEGV before it finished checking the recording",
		);
	});

	it("keeps FFmpeg's own output when the recording really cannot be decoded", async () => {
		const videoPath = path.join(tempRoot, "recording-123.webm");
		await fs.writeFile(videoPath, Buffer.alloc(4096));
		execFileMock.mockImplementation(
			(
				_file: string,
				_args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => {
				const error = new Error("Command failed") as Error & {
					code?: number;
					stderr?: string;
				};
				error.code = 1;
				error.stderr = "EBML header parsing failed";
				callback(error, "", error.stderr);
			},
		);

		const { validateRecordedVideo } = await import("./videoValidation");

		await expect(validateRecordedVideo(videoPath)).rejects.toThrow(
			"EBML header parsing failed",
		);
	});

	it.each([
		["digital silence", Buffer.alloc(2048), null, true],
		["header without samples", Buffer.alloc(0), null, false],
		[
			"decode failure with partial output",
			Buffer.alloc(2048),
			new Error("decode failed"),
			false,
		],
	] as const)("checks decoded samples for %s", async (_name, pcm, failure, expected) => {
		const audioPath = path.join(tempRoot, "audio.m4a");
		await fs.writeFile(audioPath, "container header");
		execFileMock.mockImplementation(
			(
				_file: string,
				_args: string[],
				_options: Record<string, unknown>,
				callback: ExecFileCallback,
			) => callback(failure, pcm, "Stream #0:0: Audio: aac"),
		);
		const { hasDecodableAudioSamples } = await import("./mediaProbe");
		await expect(hasDecodableAudioSamples(audioPath)).resolves.toBe(expected);
		expect(execFileMock.mock.calls[0][1]).toContain("-xerror");
		expect(execFileMock.mock.calls[0][2]).toMatchObject({ encoding: "buffer" });
	});

	it("does not invoke a decoder for missing or empty audio files", async () => {
		const { hasDecodableAudioSamples } = await import("./mediaProbe");
		const audioPath = path.join(tempRoot, "empty.m4a");
		await expect(hasDecodableAudioSamples(audioPath)).resolves.toBe(false);
		await fs.writeFile(audioPath, "");
		await expect(hasDecodableAudioSamples(audioPath)).resolves.toBe(false);
		expect(execFileMock).not.toHaveBeenCalled();
	});

	it("finds an audio stream line without backtracking on long lines", async () => {
		const { hasAudioStreamLine } = await import("./mediaProbe");
		expect(hasAudioStreamLine("  Stream #0:1(und): Audio: aac (LC), 48000 Hz")).toBe(true);
		expect(hasAudioStreamLine("  Stream #0:0: Video: h264\nAudio: aac")).toBe(false);
		const longLine = "Stream #0:0 ".repeat(50_000);
		const startedAt = performance.now();
		expect(hasAudioStreamLine(longLine)).toBe(false);
		expect(hasAudioStreamLine(`${longLine}Audio: aac`)).toBe(true);
		expect(performance.now() - startedAt).toBeLessThan(500);
	});

	it("finds the native mix tag on its own metadata line, fast on long whitespace", async () => {
		const { hasNativeMacMixTag } = await import("./mediaProbe");
		expect(
			hasNativeMacMixTag(
				"  Metadata:\n    framelo_audio_mix: system-microphone-v1\n  Stream",
			),
		).toBe(true);
		expect(hasNativeMacMixTag("framelo_audio_mix : system-microphone-v1\r\n")).toBe(true);
		expect(hasNativeMacMixTag("    framelo_audio_mix: system-microphone-v2\n")).toBe(false);
		expect(hasNativeMacMixTag("title: framelo_audio_mix: system-microphone-v1")).toBe(false);
		const startedAt = performance.now();
		expect(hasNativeMacMixTag(`${"\n \t".repeat(50_000)}framelo_audio_mix:`)).toBe(false);
		expect(hasNativeMacMixTag(`framelo_audio_mix${" ".repeat(100_000)}x`)).toBe(false);
		expect(performance.now() - startedAt).toBeLessThan(500);
	});
});
