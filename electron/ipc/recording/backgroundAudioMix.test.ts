import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
	app: { getPath: () => os.tmpdir() },
	BrowserWindow: { getAllWindows: () => [] },
}));

import { findAudioMixTempPaths } from "./audioMixTempFiles";
import {
	type AudioMixPlan,
	type AudioMixStatusEvent,
	type BackgroundAudioMixDeps,
	createBackgroundAudioMixer,
	DEBUG_MIX_DELAY_ENV,
	readDebugMixDelayMs,
} from "./backgroundAudioMix";
import {
	getCaptureMarkerPath,
	readCaptureMarker,
	writeCaptureMarker,
} from "./unfinishedRecordings";

let dir = "";
let videoPath = "";
let plan: AudioMixPlan;
let tempCounter = 0;

beforeEach(async () => {
	dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "framelo-bg-mix-")));
	videoPath = path.join(dir, "recording-1.mp4");
	plan = {
		videoPath,
		systemAudioPath: path.join(dir, "recording-1.system.m4a"),
		microphonePath: path.join(dir, "recording-1.mic.m4a"),
	};
	await fs.writeFile(videoPath, "unmixed video");
	await fs.writeFile(plan.systemAudioPath, "system audio");
	await fs.writeFile(plan.microphonePath, "mic audio");
	await writeCaptureMarker({
		videoPath,
		systemAudioPath: plan.systemAudioPath,
		microphonePath: plan.microphonePath,
	});
});

afterEach(async () => {
	await fs.rm(dir, { recursive: true, force: true });
});

function deferred() {
	let resolve: () => void = () => undefined;
	let reject: (error: unknown) => void = () => undefined;
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

async function exists(filePath: string) {
	return fs.access(filePath).then(
		() => true,
		() => false,
	);
}

/** A mix that writes "mixed video" once `gate` resolves (immediately without one). */
function fakeMix(gate?: Promise<void>) {
	return vi.fn<BackgroundAudioMixDeps["mix"]>(async (_plan, outputPath, signal) => {
		await fs.writeFile(outputPath, "partial");
		await gate;
		signal.throwIfAborted();
		await fs.writeFile(outputPath, "mixed video");
	});
}

function createMixer(overrides: Partial<BackgroundAudioMixDeps> = {}) {
	const events: AudioMixStatusEvent[] = [];
	const mixer = createBackgroundAudioMixer({
		mix: fakeMix(),
		createTempPath: (video) => `${video}.mix-test${++tempCounter}.tmp`,
		debugDelayMs: () => 0,
		startDelayMs: 0,
		isHeld: () => false,
		notify: (event) => events.push(event),
		publishGraceMs: 1,
		...overrides,
	});
	return { mixer, events };
}

describe("background audio mix", () => {
	it("mixes after the reservation starts, then swaps the video in and clears the marker last", async () => {
		const gate = deferred();
		const mix = fakeMix(gate.promise);
		const { mixer, events } = createMixer({ mix });
		const reservation = mixer.reserve(videoPath);
		expect(mixer.isPending(videoPath)).toBe(true);
		expect(mix).not.toHaveBeenCalled();

		reservation.start(plan);
		await vi.waitFor(() => expect(mix).toHaveBeenCalledOnce());
		expect(mix.mock.calls[0]?.[0]).toEqual(plan);
		// While the mix runs, the recording is unmixed and still marked as unfinished,
		// flagged as only lacking its mix (the next launch redoes it silently).
		expect(await fs.readFile(videoPath, "utf8")).toBe("unmixed video");
		expect(await readCaptureMarker(videoPath)).toMatchObject({
			videoFileName: "recording-1.mp4",
			microphoneFileName: "recording-1.mic.m4a",
			awaitingAudioMix: true,
		});

		gate.resolve();
		expect(await mixer.finish(videoPath)).toBe("published");
		expect(await fs.readFile(videoPath, "utf8")).toBe("mixed video");
		expect(await exists(getCaptureMarkerPath(videoPath))).toBe(false);
		expect(await findAudioMixTempPaths(videoPath)).toEqual([]);
		expect(mixer.isPending(videoPath)).toBe(false);
		expect(events).toEqual([{ videoPath, status: "published" }]);
		// The sidecars stay for editing.
		expect(await exists(plan.systemAudioPath)).toBe(true);
		expect(await exists(plan.microphonePath)).toBe(true);
	});

	it("makes readers wait for a running mix, and not for anything else", async () => {
		const gate = deferred();
		const { mixer } = createMixer({ mix: fakeMix(gate.promise) });
		expect(await mixer.waitForMix(path.join(dir, "other.mp4"))).toBeNull();

		mixer.reserve(videoPath).start(plan);
		let settled = false;
		const waiting = mixer.waitForMix(videoPath).then((status) => {
			settled = true;
			return status;
		});
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(settled).toBe(false);

		gate.resolve();
		expect(["staged", "published"]).toContain(await waiting);
		await vi.waitFor(() => expect(mixer.isPending(videoPath)).toBe(false));
	});

	it("keeps the unmixed video under an editor that shows it and swaps it in once released", async () => {
		let held = true;
		const { mixer } = createMixer({ isHeld: () => held });
		mixer.reserve(videoPath).start(plan);

		expect(await mixer.finish(videoPath)).toBe("staged");
		expect(await fs.readFile(videoPath, "utf8")).toBe("unmixed video");
		expect(await exists(getCaptureMarkerPath(videoPath))).toBe(true);
		const [stagedPath] = await findAudioMixTempPaths(videoPath);
		expect(await fs.readFile(stagedPath ?? "", "utf8")).toBe("mixed video");
		// Still pending: crash recovery must not offer it in this run.
		expect(mixer.isPending(videoPath)).toBe(true);

		mixer.schedulePublishCheck();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(await fs.readFile(videoPath, "utf8")).toBe("unmixed video");

		held = false;
		mixer.schedulePublishCheck();
		await vi.waitFor(async () =>
			expect(await fs.readFile(videoPath, "utf8")).toBe("mixed video"),
		);
		await vi.waitFor(async () =>
			expect(await exists(getCaptureMarkerPath(videoPath))).toBe(false),
		);
		expect(mixer.isPending(videoPath)).toBe(false);
	});

	it("retries a failed mix once, as the synchronous fallback did", async () => {
		let calls = 0;
		const mix = vi.fn<BackgroundAudioMixDeps["mix"]>(async (_plan, outputPath) => {
			calls++;
			await fs.writeFile(outputPath, calls === 1 ? "broken" : "mixed video");
			if (calls === 1) throw new Error("ffmpeg crashed");
		});
		const { mixer, events } = createMixer({ mix });
		mixer.reserve(videoPath).start(plan);

		expect(await mixer.finish(videoPath)).toBe("published");
		expect(mix).toHaveBeenCalledTimes(2);
		expect(await fs.readFile(videoPath, "utf8")).toBe("mixed video");
		expect(await findAudioMixTempPaths(videoPath)).toEqual([]);
		expect(events.map((event) => event.status)).toEqual(["published"]);
	});

	it("keeps the video, both sidecars and the marker when the mix fails twice", async () => {
		const mix = vi.fn<BackgroundAudioMixDeps["mix"]>(async (_plan, outputPath) => {
			await fs.writeFile(outputPath, "broken");
			throw new Error("The recording audio mix contains no decodable samples.");
		});
		const { mixer, events } = createMixer({ mix });
		mixer.reserve(videoPath).start(plan);

		expect(await mixer.waitForMix(videoPath)).toBe("failed");
		expect(mix).toHaveBeenCalledTimes(2);
		expect(await fs.readFile(videoPath, "utf8")).toBe("unmixed video");
		expect(await fs.readFile(plan.systemAudioPath, "utf8")).toBe("system audio");
		expect(await fs.readFile(plan.microphonePath, "utf8")).toBe("mic audio");
		// The next launch offers recovery, which mixes again; this run does not.
		expect(await exists(getCaptureMarkerPath(videoPath))).toBe(true);
		expect(mixer.isPending(videoPath)).toBe(true);
		expect(await findAudioMixTempPaths(videoPath)).toEqual([]);
		expect(events).toEqual([
			expect.objectContaining({
				videoPath,
				status: "failed",
				error: expect.stringContaining("no decodable samples"),
			}),
		]);
		// Readers are not blocked by a failed mix.
		expect(await mixer.finish(videoPath)).toBe("failed");
	});

	it("releases its readers even when the status can't be reported", async () => {
		const mix = vi.fn<BackgroundAudioMixDeps["mix"]>(async () => {
			throw new Error("ffmpeg is missing");
		});
		const notify = vi.fn(() => {
			throw new Error("Object has been destroyed");
		});
		const { mixer } = createMixer({ mix, notify });
		mixer.reserve(videoPath).start(plan);

		expect(await mixer.waitForMix(videoPath)).toBe("failed");
		expect(notify).toHaveBeenCalledOnce();
		expect(await exists(getCaptureMarkerPath(videoPath))).toBe(true);
	});

	it("discards a running mix without bringing a deleted video back", async () => {
		const gate = deferred();
		const mix = fakeMix(gate.promise);
		const { mixer, events } = createMixer({ mix });
		mixer.reserve(videoPath).start(plan);
		await vi.waitFor(() => expect(mix).toHaveBeenCalledOnce());

		const discarding = mixer.discard(videoPath);
		gate.resolve();
		await discarding;
		await fs.rm(videoPath);

		expect(mix).toHaveBeenCalledOnce();
		expect(mixer.isPending(videoPath)).toBe(false);
		expect(await exists(videoPath)).toBe(false);
		expect(await findAudioMixTempPaths(videoPath)).toEqual([]);
		expect(events).toEqual([]);
	});

	it("drops a staged mix whose video was deleted or moved meanwhile", async () => {
		let held = true;
		const { mixer } = createMixer({ isHeld: () => held });
		mixer.reserve(videoPath).start(plan);
		expect(await mixer.finish(videoPath)).toBe("staged");

		await fs.rm(videoPath);
		held = false;
		expect(await mixer.finish(videoPath)).toBe("discarded");
		expect(await exists(videoPath)).toBe(false);
		expect(await findAudioMixTempPaths(videoPath)).toEqual([]);
		expect(mixer.isPending(videoPath)).toBe(false);
	});

	it("forgets an abandoned reservation (the stop failed and mixed synchronously)", async () => {
		const mix = fakeMix();
		const { mixer } = createMixer({ mix });
		const reservation = mixer.reserve(videoPath);
		reservation.abandon();
		reservation.start(plan);
		expect(mixer.isPending(videoPath)).toBe(false);
		expect(await mixer.waitForMix(videoPath)).toBeNull();
		expect(mix).not.toHaveBeenCalled();
	});

	it("at quit, puts staged mixes in place and leaves running ones for crash recovery", async () => {
		const secondVideo = path.join(dir, "recording-2.mp4");
		await fs.writeFile(secondVideo, "second unmixed");
		await writeCaptureMarker({ videoPath: secondVideo });
		const gate = deferred();
		const mixes = new Map<string, ReturnType<typeof fakeMix>>([
			[videoPath, fakeMix()],
			[secondVideo, fakeMix(gate.promise)],
		]);
		const { mixer } = createMixer({
			isHeld: () => true,
			mix: (mixPlan, outputPath, signal) =>
				mixes.get(mixPlan.videoPath)!(mixPlan, outputPath, signal),
		});
		mixer.reserve(videoPath).start(plan);
		expect(await mixer.finish(videoPath)).toBe("staged");
		mixer.reserve(secondVideo).start({ ...plan, videoPath: secondVideo });
		await vi.waitFor(async () =>
			expect(await findAudioMixTempPaths(secondVideo)).toHaveLength(1),
		);

		mixer.shutdown();

		expect(await fs.readFile(videoPath, "utf8")).toBe("mixed video");
		expect(await exists(getCaptureMarkerPath(videoPath))).toBe(false);
		// The running mix was killed: its partial file is gone and its marker stays.
		expect(await fs.readFile(secondVideo, "utf8")).toBe("second unmixed");
		expect(await findAudioMixTempPaths(secondVideo)).toEqual([]);
		expect(await exists(getCaptureMarkerPath(secondVideo))).toBe(true);
		gate.resolve();
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(await fs.readFile(secondVideo, "utf8")).toBe("second unmixed");
		expect(await findAudioMixTempPaths(secondVideo)).toEqual([]);
	});

	it("waits for the debug delay before mixing, and a discard cuts it short", async () => {
		const mix = fakeMix();
		const { mixer } = createMixer({ mix, debugDelayMs: () => 60_000 });
		mixer.reserve(videoPath).start(plan);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(mix).not.toHaveBeenCalled();
		expect(mixer.statusOf(videoPath)).toBe("mixing");

		await mixer.discard(videoPath);
		expect(mix).not.toHaveBeenCalled();
		expect(await exists(getCaptureMarkerPath(videoPath))).toBe(true);
	});
});

describe("background audio mix start delay", () => {
	it("waits before mixing so the editor loads first, unless a reader needs the mix", async () => {
		const mix = fakeMix();
		const { mixer } = createMixer({ mix, startDelayMs: 60_000 });
		mixer.reserve(videoPath).start(plan);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(mix).not.toHaveBeenCalled();

		expect(await mixer.waitForMix(videoPath)).toBe("staged");
		expect(mix).toHaveBeenCalledTimes(1);
	});

	it("starts at once when a reader asked before the delay began", async () => {
		const mix = fakeMix();
		const { mixer } = createMixer({ mix, startDelayMs: 60_000 });
		const reservation = mixer.reserve(videoPath);
		const waiting = mixer.waitForMix(videoPath);
		reservation.start(plan);
		expect(await waiting).toBe("staged");
		expect(mix).toHaveBeenCalledTimes(1);
	});
});

describe("readDebugMixDelayMs", () => {
	it("is off unless the variable holds a positive number of milliseconds", () => {
		expect(readDebugMixDelayMs({})).toBe(0);
		expect(readDebugMixDelayMs({ [DEBUG_MIX_DELAY_ENV]: "" })).toBe(0);
		expect(readDebugMixDelayMs({ [DEBUG_MIX_DELAY_ENV]: "abc" })).toBe(0);
		expect(readDebugMixDelayMs({ [DEBUG_MIX_DELAY_ENV]: "-5" })).toBe(0);
		expect(readDebugMixDelayMs({ [DEBUG_MIX_DELAY_ENV]: "5000" })).toBe(5000);
		expect(readDebugMixDelayMs({ [DEBUG_MIX_DELAY_ENV]: "99999999" })).toBe(600_000);
	});
});

describe("findAudioMixTempPaths", () => {
	it("lists only this video's mix staging files", async () => {
		const own = [`${videoPath}.mix-a.tmp`, `${videoPath}.mix-b.tmp`];
		for (const filePath of [
			...own,
			path.join(dir, "recording-10.mp4.mix-c.tmp"),
			`${videoPath}.mix-d.partial`,
			`${videoPath}.recovering-e`,
		]) {
			await fs.writeFile(filePath, "x");
		}
		expect((await findAudioMixTempPaths(videoPath)).sort()).toEqual(own.sort());
		expect(await findAudioMixTempPaths(path.join(dir, "missing", "video.mp4"))).toEqual([]);
	});
});
