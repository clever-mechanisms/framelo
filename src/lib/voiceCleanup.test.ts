import { describe, expect, it } from "vitest";
import {
	buildVoiceCleanupFilterGraph,
	FrameEnergyMeter,
	findNoiseProfileWindow,
	getVoiceCleanupFingerprint,
	getVoiceCleanupNoiseFloorDb,
	getVoiceCleanupOutputExtension,
	getVoiceIsolationWet,
	normalizeMicNoiseRemoval,
	shouldCleanMic,
	VOICE_CLEANUP_FRAME_SAMPLES,
	VOICE_CLEANUP_PREROLL_SAMPLES,
} from "./voiceCleanup";

const SPAN = VOICE_CLEANUP_PREROLL_SAMPLES / VOICE_CLEANUP_FRAME_SAMPLES;
const fromDb = (db: number) => 10 ** (db / 10);

describe("voice cleanup levels (Cap VoiceIsolation)", () => {
	it("keeps Cap's strengths and is off by default", () => {
		expect(getVoiceIsolationWet("light")).toBe(0.7);
		expect(getVoiceIsolationWet("balanced")).toBe(0.9);
		expect(getVoiceIsolationWet("strong")).toBe(0.98);
		expect(getVoiceIsolationWet("off")).toBe(0);
	});

	it("normalizes unknown and missing values to off", () => {
		expect(normalizeMicNoiseRemoval(undefined)).toBe("off");
		expect(normalizeMicNoiseRemoval("loud")).toBe("off");
		expect(normalizeMicNoiseRemoval(0.9)).toBe("off");
		expect(normalizeMicNoiseRemoval("strong")).toBe("strong");
	});

	it("only cleans an audible mic (Cap's -30 dB gate)", () => {
		expect(shouldCleanMic("balanced", 1)).toBe(true);
		expect(shouldCleanMic("balanced", 0.05)).toBe(true);
		expect(shouldCleanMic("balanced", 0.03)).toBe(false);
		expect(shouldCleanMic("balanced", 0)).toBe(false);
		expect(shouldCleanMic("balanced", Number.NaN)).toBe(false);
		expect(shouldCleanMic("off", 1)).toBe(false);
	});
});

describe("findNoiseProfileWindow", () => {
	it("finds the quietest stretch and its level", () => {
		const frames = [
			...Array(100).fill(fromDb(-20)),
			...Array(SPAN).fill(fromDb(-55)),
			...Array(100).fill(fromDb(-22)),
		];
		const window = findNoiseProfileWindow(frames);
		expect(window).not.toBeNull();
		expect(window?.startSample).toBe(100 * VOICE_CLEANUP_FRAME_SAMPLES);
		expect(window?.sampleCount).toBe(VOICE_CLEANUP_PREROLL_SAMPLES);
		expect(window?.noiseDb).toBeCloseTo(-55, 5);
		// The voice level: the 95th percentile frame.
		expect(window?.typicalDb).toBeCloseTo(-20, 5);
	});

	it("still finds the noise when most of the take is pauses", () => {
		// Speech 20% of the time (one second in five) over a slightly fluctuating noise floor:
		// the median frame is noise, yet there clearly is a voice to keep and a floor to learn.
		const frames = Array.from({ length: SPAN * 20 }, (_, index) =>
			Math.floor(index / SPAN) % 10 < 2 ? fromDb(-20) : fromDb(-55 + (index % 3) * 0.5),
		);
		const window = findNoiseProfileWindow(frames);
		expect(window).not.toBeNull();
		expect(window?.noiseDb).toBeLessThan(-30);
		expect(window?.typicalDb).toBeCloseTo(-20, 5);
	});

	it("returns null for a steady noise floor with no voice at all", () => {
		const frames = Array.from({ length: SPAN * 10 }, (_, index) =>
			fromDb(-55 + (index % 7) * 0.5),
		);
		expect(findNoiseProfileWindow(frames)).toBeNull();
	});

	it("skips digital silence such as start padding", () => {
		const frames = [
			...Array(SPAN * 2).fill(0),
			...Array(80).fill(fromDb(-20)),
			...Array(SPAN).fill(fromDb(-50)),
			...Array(80).fill(fromDb(-20)),
		];
		const window = findNoiseProfileWindow(frames);
		expect(window?.startSample).toBe((SPAN * 2 + 80) * VOICE_CLEANUP_FRAME_SAMPLES);
		expect(window?.noiseDb).toBeCloseTo(-50, 5);
	});

	it("returns null when there is no pause to learn the noise from", () => {
		expect(findNoiseProfileWindow(Array(SPAN * 4).fill(fromDb(-20)))).toBeNull();
		expect(findNoiseProfileWindow(Array(SPAN * 4).fill(0))).toBeNull();
		expect(findNoiseProfileWindow(Array(SPAN - 1).fill(fromDb(-60)))).toBeNull();
		expect(findNoiseProfileWindow([])).toBeNull();
	});

	it("is deterministic and keeps the earliest of equal stretches", () => {
		const frames = [
			...Array(SPAN).fill(fromDb(-60)),
			...Array(SPAN * 3).fill(fromDb(-20)),
			...Array(SPAN).fill(fromDb(-60)),
		];
		const first = findNoiseProfileWindow(frames);
		expect(first?.startSample).toBe(0);
		expect(findNoiseProfileWindow(frames)).toEqual(first);
	});

	it("treats non-finite frames as silence", () => {
		const frames = [
			...Array(SPAN).fill(Number.NaN),
			...Array(SPAN).fill(fromDb(-20)),
			...Array(SPAN).fill(fromDb(-45)),
		];
		expect(findNoiseProfileWindow(frames)?.startSample).toBe(
			SPAN * 2 * VOICE_CLEANUP_FRAME_SAMPLES,
		);
	});
});

describe("FrameEnergyMeter", () => {
	it("measures full 480-sample frames across chunk boundaries", () => {
		const meter = new FrameEnergyMeter();
		const samples = new Float32Array(VOICE_CLEANUP_FRAME_SAMPLES * 2 + 10).fill(0.5);
		meter.push(samples.subarray(0, 7));
		meter.push(samples.subarray(7));
		expect(meter.frames()).toHaveLength(2);
		expect(meter.frames()[0]).toBeCloseTo(0.25, 6);
	});
});

describe("buildVoiceCleanupFilterGraph", () => {
	const noise = { sampleCount: VOICE_CLEANUP_PREROLL_SAMPLES, noiseDb: -54 };

	it("mixes clean and raw with Cap's wet amount and cancels afftdn's latency", () => {
		const graph = buildVoiceCleanupFilterGraph({
			level: "balanced",
			latencySamples: 1200,
			noise,
		});
		expect(graph).toContain("weights='0.9 0.1'");
		expect(graph).toContain("apad=pad_len=1200");
		// The noise sample and the latency are both cut, so the output keeps the input's length.
		expect(graph).toContain(`atrim=start_sample=${VOICE_CLEANUP_PREROLL_SAMPLES + 1200}`);
		expect(graph).toContain("afftdn=nr=40:nf=-42");
		expect(graph).toContain("asendcmd=c='0.49 afftdn sn stop'");
		expect(graph.endsWith("[out]")).toBe(true);
	});

	it("is deterministic per level", () => {
		const build = (level: "light" | "strong") =>
			buildVoiceCleanupFilterGraph({ level, latencySamples: 1200, noise });
		expect(build("light")).toBe(build("light"));
		expect(build("light")).toContain("weights='0.7 0.3'");
		expect(build("strong")).toContain("weights='0.98 0.02'");
	});

	it("clamps the noise floor to afftdn's range", () => {
		expect(getVoiceCleanupNoiseFloorDb(-120)).toBe(-80);
		expect(getVoiceCleanupNoiseFloorDb(-5)).toBe(-20);
		expect(getVoiceCleanupNoiseFloorDb(Number.NaN)).toBe(-50);
	});
});

describe("voice cleanup cache naming", () => {
	it("keeps the mic routing extension", () => {
		expect(getVoiceCleanupOutputExtension("/r/a.mic.wav")).toBe("wav");
		expect(getVoiceCleanupOutputExtension("/r/a.mic.m4a")).toBe("m4a");
		expect(getVoiceCleanupOutputExtension("/r/a.mic.webm")).toBe("m4a");
	});

	it("changes with the level and the source file's state", () => {
		const base = {
			sourcePath: "/r/a.mic.m4a",
			size: 10,
			mtimeMs: 5,
			level: "balanced" as const,
		};
		expect(getVoiceCleanupFingerprint(base)).toBe(getVoiceCleanupFingerprint({ ...base }));
		expect(getVoiceCleanupFingerprint(base)).not.toBe(
			getVoiceCleanupFingerprint({ ...base, level: "strong" }),
		);
		expect(getVoiceCleanupFingerprint(base)).not.toBe(
			getVoiceCleanupFingerprint({ ...base, mtimeMs: 6 }),
		);
	});
});
