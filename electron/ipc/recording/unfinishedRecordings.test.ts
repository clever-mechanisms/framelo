import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../appPaths", () => ({
	USER_DATA_PATH: "/tmp/framelo-test",
	RECORDINGS_DIR: "/tmp/framelo-test",
}));
vi.mock("../ffmpeg/binary", async () => {
	const require = createRequire(import.meta.url);
	return { getFfmpegBinaryPath: () => require("ffmpeg-static") };
});

import {
	captureMuxerFor,
	classifyCaptureBoxes,
	clearCaptureMarker,
	findUnfinishedRecordings,
	getCaptureFileState,
	getCaptureMarkerPath,
	markCaptureAwaitingAudioMix,
	parseCaptureMarker,
	readCaptureMarker,
	readTopLevelBoxes,
	recoverUnfinishedRecording,
	remuxCaptureFile,
	repairCaptureFile,
	writeCaptureMarker,
} from "./unfinishedRecordings";

const require = createRequire(import.meta.url);
const ffmpeg = require("ffmpeg-static") as string;
const run = promisify(execFile);

let dir = "";
beforeEach(async () => {
	dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "framelo-unfinished-")));
});
afterEach(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

function box(type: string, payloadBytes = 0) {
	const buffer = Buffer.alloc(8 + payloadBytes);
	buffer.writeUInt32BE(8 + payloadBytes, 0);
	buffer.write(type, 4, "latin1");
	return buffer;
}

async function writeBoxes(name: string, ...parts: Buffer[]) {
	const filePath = path.join(dir, name);
	await fs.writeFile(filePath, Buffer.concat(parts));
	return filePath;
}

/** A fragmented MP4 like the capture helper leaves behind when it is killed. */
async function makeFragmentedVideo(name: string, seconds = 3) {
	const filePath = path.join(dir, name);
	await run(ffmpeg, [
		"-v",
		"error",
		"-f",
		"lavfi",
		"-i",
		`testsrc2=s=160x90:r=30:d=${seconds}`,
		"-f",
		"lavfi",
		"-i",
		`sine=f=440:d=${seconds}`,
		"-c:v",
		"libx264",
		"-g",
		"30",
		"-pix_fmt",
		"yuv420p",
		"-c:a",
		"aac",
		"-movflags",
		"frag_keyframe",
		filePath,
	]);
	return filePath;
}

async function countVideoFrames(filePath: string) {
	const { stderr } = await run(ffmpeg, [
		"-hide_banner",
		"-i",
		filePath,
		"-map",
		"0:v:0",
		"-f",
		"null",
		"-",
	]);
	const frames = [...stderr.matchAll(/frame=\s*(\d+)/g)].at(-1)?.[1];
	return Number(frames);
}

describe("capture marker", () => {
	it("is written next to the video and removed again", async () => {
		const videoPath = path.join(dir, "recording-1.mp4");
		await writeCaptureMarker({
			videoPath,
			systemAudioPath: path.join(dir, "recording-1.system.m4a"),
			microphonePath: null,
			webcamPath: path.join(dir, "recording-1-webcam.mp4"),
			startedAt: 1234,
		});
		const markerPath = getCaptureMarkerPath(videoPath);
		expect(markerPath).toBe(path.join(dir, "recording-1.framelo-capture.json"));
		expect(parseCaptureMarker(await fs.readFile(markerPath, "utf-8"))).toEqual({
			version: 1,
			videoFileName: "recording-1.mp4",
			systemAudioFileName: "recording-1.system.m4a",
			microphoneFileName: null,
			webcamFileName: "recording-1-webcam.mp4",
			startedAt: 1234,
		});
		await clearCaptureMarker(videoPath);
		await expect(fs.access(markerPath)).rejects.toThrow();
		// Clearing twice (or a recording that never had one) is fine.
		await expect(clearCaptureMarker(videoPath)).resolves.toBeUndefined();
	});

	it("can be flagged as awaiting only its audio mix, keeping every other field", async () => {
		const videoPath = path.join(dir, "recording-1.mp4");
		await writeCaptureMarker({
			videoPath,
			systemAudioPath: path.join(dir, "recording-1.system.m4a"),
			microphonePath: path.join(dir, "recording-1.mic.m4a"),
			startedAt: 1234,
		});
		expect((await readCaptureMarker(videoPath))?.awaitingAudioMix).toBeUndefined();

		await markCaptureAwaitingAudioMix(videoPath);
		expect(await readCaptureMarker(videoPath)).toEqual({
			version: 1,
			videoFileName: "recording-1.mp4",
			systemAudioFileName: "recording-1.system.m4a",
			microphoneFileName: "recording-1.mic.m4a",
			webcamFileName: null,
			startedAt: 1234,
			awaitingAudioMix: true,
		});
		// Written aside and renamed into place: no staging file is left behind.
		expect((await fs.readdir(dir)).sort()).toEqual(["recording-1.framelo-capture.json"]);
		// Only a literal true counts.
		expect(
			parseCaptureMarker(
				JSON.stringify({
					version: 1,
					videoFileName: "recording-1.mp4",
					awaitingAudioMix: "yes",
				}),
			)?.awaitingAudioMix,
		).toBeUndefined();
	});

	it("is not created by flagging a recording that has none", async () => {
		const videoPath = path.join(dir, "recording-1.mp4");
		await expect(markCaptureAwaitingAudioMix(videoPath)).rejects.toThrow();
		expect(await fs.readdir(dir)).toEqual([]);
	});

	it("accepts only bare file names, so a marker cannot point outside its folder", () => {
		const marker = (fields: Record<string, unknown>) =>
			parseCaptureMarker(JSON.stringify({ version: 1, startedAt: 1, ...fields }));
		expect(marker({ videoFileName: "../other.mp4" })).toBeNull();
		expect(marker({ videoFileName: "/etc/recording.mp4" })).toBeNull();
		expect(marker({ videoFileName: "recording-1.txt" })).toBeNull();
		expect(parseCaptureMarker("{")).toBeNull();
		expect(
			parseCaptureMarker(JSON.stringify({ version: 2, videoFileName: "recording-1.mp4" })),
		).toBeNull();
		expect(
			marker({ videoFileName: "recording-1.mp4", systemAudioFileName: "../x.m4a" })
				?.systemAudioFileName,
		).toBeNull();
	});
});

describe("capture file state", () => {
	it("tells finished, fragmented and unreadable files apart", () => {
		// AVAssetWriter after finishWriting(), and ffmpeg without faststart.
		expect(classifyCaptureBoxes({ types: ["ftyp", "mdat", "moov"], truncated: false })).toBe(
			"complete",
		);
		expect(
			classifyCaptureBoxes({ types: ["ftyp", "free", "mdat", "moov"], truncated: false }),
		).toBe("complete");
		// A killed helper: the first fragment's moov, then fragments.
		expect(
			classifyCaptureBoxes({
				types: ["ftyp", "mdat", "moov", "mdat", "moof", "wide", "mdat"],
				truncated: false,
			}),
		).toBe("fragmented");
		// Killed while writing the second fragment, before its moof.
		expect(
			classifyCaptureBoxes({
				types: ["ftyp", "mdat", "moov", "wide", "mdat"],
				truncated: false,
			}),
		).toBe("fragmented");
		expect(classifyCaptureBoxes({ types: ["ftyp", "mdat", "moov"], truncated: true })).toBe(
			"fragmented",
		);
		// Killed before the first fragment (or a capture written without fragments).
		expect(classifyCaptureBoxes({ types: ["ftyp", "wide", "mdat"], truncated: false })).toBe(
			"unreadable",
		);
	});

	it("reads top-level boxes without loading the file, including a cut-off last box", async () => {
		const complete = await writeBoxes("a.mp4", box("ftyp", 4), box("mdat", 32), box("moov", 8));
		expect(await readTopLevelBoxes(complete)).toEqual({
			types: ["ftyp", "mdat", "moov"],
			truncated: false,
		});
		const cut = box("mdat", 64).subarray(0, 20);
		const truncated = await writeBoxes("b.mp4", box("ftyp", 4), box("moov", 8), cut);
		expect(await readTopLevelBoxes(truncated)).toEqual({
			types: ["ftyp", "moov"],
			truncated: true,
		});
		expect(await getCaptureFileState(truncated)).toBe("fragmented");
		expect(await getCaptureFileState(path.join(dir, "missing.mp4"))).toBe("unreadable");
	});
});

describe("findUnfinishedRecordings", () => {
	it("lists recordings with a marker, newest first, skipping the running capture", async () => {
		const older = await writeBoxes(
			"recording-1.mp4",
			box("ftyp"),
			box("mdat", 16),
			box("moov"),
		);
		const newer = await writeBoxes(
			"recording-2.mp4",
			box("ftyp"),
			box("wide"),
			box("mdat", 16),
		);
		const running = await writeBoxes("recording-3.mp4", box("ftyp"));
		await writeCaptureMarker({ videoPath: older, startedAt: 100 });
		await writeCaptureMarker({ videoPath: newer, startedAt: 200 });
		await writeCaptureMarker({ videoPath: running, startedAt: 300 });
		// A finished recording has no marker and is not listed.
		await writeBoxes("recording-4.mp4", box("ftyp"), box("mdat", 16), box("moov"));

		await markCaptureAwaitingAudioMix(older);

		const found = await findUnfinishedRecordings(dir, (videoPath) => videoPath === running);
		expect(found).toEqual([
			{
				videoPath: newer,
				startedAt: 200,
				bytes: 40,
				recoverable: false,
				awaitingAudioMix: false,
			},
			{
				videoPath: older,
				startedAt: 100,
				bytes: 40,
				recoverable: true,
				awaitingAudioMix: true,
			},
		]);
		await expect(fs.access(getCaptureMarkerPath(running))).resolves.toBeUndefined();
	});

	it("removes markers whose video is gone, empty, or not the marker's own", async () => {
		await writeCaptureMarker({ videoPath: path.join(dir, "recording-1.mp4") });
		await fs.writeFile(path.join(dir, "recording-2.mp4"), "");
		await writeCaptureMarker({ videoPath: path.join(dir, "recording-2.mp4") });
		await writeBoxes("recording-3.mp4", box("ftyp"), box("moov"));
		await fs.writeFile(
			path.join(dir, "recording-9.framelo-capture.json"),
			JSON.stringify({ version: 1, videoFileName: "recording-3.mp4", startedAt: 1 }),
		);
		await fs.writeFile(path.join(dir, "recording-8.framelo-capture.json"), "not json");

		expect(await findUnfinishedRecordings(dir)).toEqual([]);
		expect((await fs.readdir(dir)).sort()).toEqual(["recording-2.mp4", "recording-3.mp4"]);
	});

	it("returns nothing for a missing folder", async () => {
		expect(await findUnfinishedRecordings(path.join(dir, "missing"))).toEqual([]);
	});
});

describe("repairCaptureFile", () => {
	it("picks ffmpeg's muxer from the capture's extension", () => {
		expect(captureMuxerFor("/r/recording-1.mp4")).toBe("mp4");
		expect(captureMuxerFor("/r/recording-1.system.m4a")).toBe("ipod");
		expect(captureMuxerFor("/r/recording-1.MOV")).toBe("mov");
	});

	it("remuxes a fragmented capture into a regular file with every frame", async () => {
		const videoPath = await makeFragmentedVideo("recording-1.mp4");
		expect(await getCaptureFileState(videoPath)).toBe("fragmented");
		const frames = await countVideoFrames(videoPath);

		expect(await repairCaptureFile(videoPath, remuxCaptureFile)).toBe("fragmented");
		expect(await getCaptureFileState(videoPath)).toBe("complete");
		expect(await countVideoFrames(videoPath)).toBe(frames);
		expect(await fs.readdir(dir)).toEqual(["recording-1.mp4"]);
	}, 30000);

	it("keeps what was written before a capture was cut off mid-fragment", async () => {
		const videoPath = await makeFragmentedVideo("recording-1.mp4", 4);
		const { size } = await fs.stat(videoPath);
		await fs.truncate(videoPath, size - 2000);

		await repairCaptureFile(videoPath, remuxCaptureFile);
		expect(await getCaptureFileState(videoPath)).toBe("complete");
		expect(await countVideoFrames(videoPath)).toBeGreaterThanOrEqual(60);
	}, 30000);

	it("leaves complete and unreadable files alone", async () => {
		const remux = vi.fn(async () => {});
		const complete = await writeBoxes("a.mp4", box("ftyp"), box("mdat", 8), box("moov"));
		const unreadable = await writeBoxes("b.mp4", box("ftyp"), box("mdat", 8));
		expect(await repairCaptureFile(complete, remux)).toBe("complete");
		expect(await repairCaptureFile(unreadable, remux)).toBe("unreadable");
		expect(remux).not.toHaveBeenCalled();
	});

	it("keeps the original when the remux fails or produces no complete file", async () => {
		const videoPath = await writeBoxes("a.mp4", box("ftyp"), box("moov"), box("moof"));
		const original = await fs.readFile(videoPath);
		await expect(
			repairCaptureFile(videoPath, async () => {
				throw new Error("ffmpeg failed");
			}),
		).rejects.toThrow("ffmpeg failed");
		await expect(
			repairCaptureFile(videoPath, async (_input, output) => {
				await fs.writeFile(output, Buffer.concat([box("ftyp"), box("mdat")]));
			}),
		).rejects.toThrow("did not produce a complete file");
		expect(await fs.readFile(videoPath)).toEqual(original);
		expect(await fs.readdir(dir)).toEqual(["a.mp4"]);
	});
});

describe("recoverUnfinishedRecording", () => {
	const fragmented = () => [
		box("ftyp"),
		box("mdat", 8),
		box("moov"),
		box("moof"),
		box("mdat", 8),
	];
	const regularize = vi.fn(async (_input: string, output: string) => {
		await fs.writeFile(output, Buffer.concat([box("ftyp"), box("mdat", 16), box("moov")]));
	});

	it("repairs every file, sets unreadable sidecars aside, finalizes, and drops the marker", async () => {
		const videoPath = await writeBoxes("recording-1.mp4", ...fragmented());
		const systemPath = await writeBoxes("recording-1.system.m4a", ...fragmented());
		// The microphone writer was killed before its first fragment.
		const micPath = await writeBoxes("recording-1.mic.m4a", box("ftyp"), box("mdat", 8));
		const webcamPath = await writeBoxes("recording-1-webcam.mp4", ...fragmented());
		await writeCaptureMarker({
			videoPath,
			systemAudioPath: systemPath,
			microphonePath: micPath,
			webcamPath,
		});
		const finalize = vi.fn(async () => {});

		await expect(
			recoverUnfinishedRecording(videoPath, { remux: regularize, finalize }),
		).resolves.toEqual({ videoPath, webcamPath });
		expect(finalize).toHaveBeenCalledWith({
			videoPath,
			systemAudioPath: systemPath,
			microphonePath: null,
		});
		for (const filePath of [videoPath, systemPath, webcamPath]) {
			expect(await getCaptureFileState(filePath)).toBe("complete");
		}
		const names = await fs.readdir(dir);
		expect(names).not.toContain("recording-1.mic.m4a");
		expect(names.some((name) => name.startsWith("recording-1.mic.m4a.unusable-"))).toBe(true);
		expect(names).not.toContain("recording-1.framelo-capture.json");
	});

	it("fails and keeps the marker when nothing of the video was saved", async () => {
		const videoPath = await writeBoxes("recording-1.mp4", box("ftyp"), box("mdat", 8));
		await writeCaptureMarker({ videoPath });
		const finalize = vi.fn(async () => {});
		await expect(
			recoverUnfinishedRecording(videoPath, { remux: regularize, finalize }),
		).rejects.toThrow("can't be recovered");
		expect(finalize).not.toHaveBeenCalled();
		await expect(fs.access(getCaptureMarkerPath(videoPath))).resolves.toBeUndefined();
	});

	it("refuses a recording without a marker", async () => {
		const videoPath = await writeBoxes("recording-1.mp4", ...fragmented());
		await expect(
			recoverUnfinishedRecording(videoPath, { remux: regularize, finalize: vi.fn() }),
		).rejects.toThrow("no unfinished capture");
	});

	it("keeps the marker when finishing the recording fails", async () => {
		const videoPath = await writeBoxes("recording-1.mp4", ...fragmented());
		await writeCaptureMarker({ videoPath });
		await expect(
			recoverUnfinishedRecording(videoPath, {
				remux: regularize,
				finalize: async () => {
					throw new Error("invalid video");
				},
			}),
		).rejects.toThrow("invalid video");
		await expect(fs.access(getCaptureMarkerPath(videoPath))).resolves.toBeUndefined();
	});
});
