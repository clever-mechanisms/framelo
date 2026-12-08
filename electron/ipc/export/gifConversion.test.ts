import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ffmpegPath = (() => {
	try {
		const resolved = createRequire(import.meta.url)("ffmpeg-static");
		return typeof resolved === "string" && existsSync(resolved) ? resolved : null;
	} catch {
		return null;
	}
})();

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	tempRoot: "",
}));
vi.mock("electron", () => ({
	ipcMain: {
		handle: (name: string, handler: (...args: unknown[]) => unknown) =>
			mocks.handlers.set(name, handler),
	},
	app: { getPath: () => mocks.tempRoot },
}));
vi.mock("../ffmpeg/binary", () => ({ getFfmpegBinaryPath: () => ffmpegPath }));

import { closeExportStream, isOwnedExportPath, openExportStream } from "./exportStream";
import { registerGifExportHandlers } from "./gifConversion";

type Sender = EventEmitter & { send: ReturnType<typeof vi.fn>; isDestroyed: () => boolean };

function createSender(): Sender {
	const sender = new EventEmitter() as Sender;
	sender.send = vi.fn();
	sender.isDestroyed = () => false;
	return sender;
}

async function createOwnedMp4(durationSec: number) {
	const { streamId, tempPath } = await openExportStream({ extension: "mp4" });
	await closeExportStream(streamId);
	execFileSync(ffmpegPath as string, [
		"-v",
		"error",
		"-y",
		"-f",
		"lavfi",
		"-i",
		`testsrc2=size=320x180:rate=30:duration=${durationSec}`,
		"-pix_fmt",
		"yuv420p",
		tempPath,
	]);
	return tempPath;
}

function convert(sender: Sender, payload: Record<string, unknown>) {
	return mocks.handlers.get("export-convert-to-gif")?.({ sender }, payload) as Promise<{
		success: boolean;
		canceled?: boolean;
		tempPath?: string;
		error?: string;
	}>;
}

function gifsUnder(directory: string): string[] {
	return readdirSync(directory, { recursive: true, encoding: "utf8" }).filter((entry) =>
		entry.endsWith(".gif"),
	);
}

describe.skipIf(!ffmpegPath)("export-convert-to-gif", () => {
	beforeAll(() => {
		mocks.tempRoot = mkdtempSync(join(tmpdir(), "framelo-gif-ipc-"));
		registerGifExportHandlers({
			isTempPathSafe: (candidate) => candidate.startsWith(`${mocks.tempRoot}/`),
		});
	});
	afterAll(() => {
		rmSync(mocks.tempRoot, { recursive: true, force: true });
	});
	beforeEach(() => {
		for (const entry of readdirSync(mocks.tempRoot)) {
			rmSync(join(mocks.tempRoot, entry), { recursive: true, force: true });
		}
	});

	it("replaces the owned MP4 temp with an owned looping GIF temp", async () => {
		const mp4 = await createOwnedMp4(1);
		const sender = createSender();
		const result = await convert(sender, { jobId: "job-1", tempPath: mp4, frameRate: 10 });

		expect(result.success).toBe(true);
		const gif = result.tempPath as string;
		expect(readFileSync(gif).subarray(0, 6).toString("latin1")).toBe("GIF89a");
		expect(isOwnedExportPath(gif)).toBe(true);
		expect(existsSync(mp4)).toBe(false);
		expect(isOwnedExportPath(mp4)).toBe(false);
		// The MP4's stream session folder goes with it; only the GIF's folder is left.
		expect(existsSync(dirname(mp4))).toBe(false);
		expect(readdirSync(mocks.tempRoot)).toHaveLength(1);
		expect(gifsUnder(mocks.tempRoot)).toHaveLength(1);
		expect(readdirSync(mocks.tempRoot, { recursive: true }).join(",")).not.toContain(
			"palette.png",
		);
		const progress = sender.send.mock.calls.map(([, payload]) => payload.progress);
		expect(progress.at(-1)).toBe(1);
		expect(sender.send.mock.calls.every(([, payload]) => payload.jobId === "job-1")).toBe(true);
		expect(sender.listenerCount("destroyed")).toBe(0);
	});

	it("refuses paths the export pipeline did not produce and leaves them alone", async () => {
		const { streamId, tempPath } = await openExportStream({ extension: "mp4" });
		await closeExportStream(streamId, { abort: true });
		const stray = join(mocks.tempRoot, "stray.mp4");
		execFileSync(ffmpegPath as string, [
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			"testsrc2=size=64x64:rate=10:duration=0.2",
			stray,
		]);
		const sender = createSender();
		expect(await convert(sender, { jobId: "job-2", tempPath: stray, frameRate: 10 })).toEqual({
			success: false,
			error: "Temp path is not an app-managed export temp",
		});
		expect(await convert(sender, { jobId: "job-2", tempPath, frameRate: 10 })).toMatchObject({
			success: false,
		});
		expect(existsSync(stray)).toBe(true);
		expect(
			(await convert(sender, { jobId: "bad id!", tempPath: stray, frameRate: 10 })).error,
		).toBe("Invalid GIF conversion request");
		expect(
			(await convert(sender, { jobId: "job-2", tempPath: stray, frameRate: 60 })).error,
		).toBe("Invalid GIF conversion request");
	});

	it("stops FFmpeg on Cancel and leaves no GIF or MP4 behind", async () => {
		const mp4 = await createOwnedMp4(20);
		const sender = createSender();
		// Cancel once FFmpeg is in the encode pass, with the GIF partly written.
		const encoding = new Promise<void>((resolve) => {
			sender.send.mockImplementation((_channel, payload: { progress: number }) => {
				if (payload.progress > 0.35) resolve();
			});
		});
		const pending = convert(sender, { jobId: "job-3", tempPath: mp4, frameRate: 30 });
		await encoding;
		expect(gifsUnder(mocks.tempRoot)).toHaveLength(1);
		await mocks.handlers.get("export-convert-to-gif-cancel")?.({}, "job-3");
		expect(await pending).toMatchObject({ success: false, canceled: true });
		expect(existsSync(mp4)).toBe(false);
		expect(isOwnedExportPath(mp4)).toBe(false);
		expect(gifsUnder(mocks.tempRoot)).toEqual([]);
	});

	it("stops FFmpeg when the editor window goes away", async () => {
		const mp4 = await createOwnedMp4(20);
		const sender = createSender();
		const pending = convert(sender, { jobId: "job-4", tempPath: mp4, frameRate: 30 });
		sender.emit("destroyed");
		expect(await pending).toMatchObject({ success: false, canceled: true });
		expect(gifsUnder(mocks.tempRoot)).toEqual([]);
		expect(sender.listenerCount("destroyed")).toBe(0);
	});
});
