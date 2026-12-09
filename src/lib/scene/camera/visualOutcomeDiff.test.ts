import { describe, expect, it, vi } from "vitest";
import type { VideoFrameRgba } from "./smartZoomTypes";
import {
	analyzeActionVisualOutcome,
	analyzeDirtyRectOutcome,
	analyzeVisualOutcomes,
	createHtmlVideoFrameSampler,
	detectAutonomousVisualEvents,
	downsampleFrameToRgbGrid,
	FrameBudget,
} from "./visualOutcomeDiff";

function frame(...boxes: number[][]): VideoFrameRgba {
	const data = new Uint8ClampedArray(32 * 18 * 4);
	for (const [x, y, w, h, blue = 255] of boxes)
		for (let row = y; row < y + h; row++)
			for (let col = x; col < x + w; col++) data[4 * (row * 32 + col) + 2] = blue;
	return { width: 32, height: 18, data };
}
const blank = frame(),
	popup = frame([18, 5, 8, 4]);
const action = { timeMs: 1000, focus: { cx: 0.1, cy: 0.6 } };
const sampled = (at: (time: number) => VideoFrameRgba | null) => ({
	sampleFrame: vi.fn(async (t: number) => at(t)),
});
const after = (image: VideoFrameRgba) => sampled((t) => (t < 1000 ? blank : image));

describe("visual outcome analysis", () => {
	it("averages all pixels and ignores alpha, including frames smaller than the grid", () => {
		const data = new Uint8Array(64 * 18 * 4);
		data.set([255, 0, 127, 0, 0, 255, 127, 255]);
		const grid = downsampleFrameToRgbGrid({ width: 64, height: 18, data });
		expect(grid.length).toBe(1728);
		expect(Array.from(grid.slice(0, 2))).toEqual([0.5, 0.5]);
		expect(grid[2]).toBeCloseTo(127 / 255);
		expect(
			downsampleFrameToRgbGrid({
				width: 1,
				height: 1,
				data: new Uint8Array([0, 255, 0, 0]),
			}).at(-2),
		).toBe(1);
	});
	it("finds remote changes in a single RGB channel and stops after two quiet frames", async () => {
		const sampler = after(popup);
		expect(await analyzeActionVisualOutcome(action, sampler)).toMatchObject({
			kind: "localRemoteResult",
			source: "frameDiff",
			peakTimeMs: 1160,
			totalCoverage: 32 / 576,
			isSustainedMotion: false,
			bounds: { x: 18 / 32, y: 5 / 18, width: 8 / 32, height: 4 / 18 },
		});
		expect(sampler.sampleFrame.mock.calls.flat()).toEqual([880, 1160, 1420, 1740]);
	});
	it("connects diagonal cells and merges a sibling across one empty column", async () => {
		const panel = frame([0, 5, 1, 1], [1, 6, 1, 1], [2, 7, 1, 1], [4, 6, 2, 2]);
		const outcome = await analyzeActionVisualOutcome(action, after(panel));
		expect(outcome.kind).toBe("localNearClick");
		expect(outcome.bounds?.width).toBe(6 / 32);
	});
	it.each([
		frame([0, 7, 2, 1]),
		frame([26, 0, 4, 1]),
		frame([9, 9, 5, 5, 10]),
	])("drops tiny components, menu clock updates and sub-threshold noise", async (image) => {
		expect((await analyzeActionVisualOutcome(action, after(image))).kind).toBe("none");
	});
	it("classifies both widespread change and sustained local playback as transitions", async () => {
		expect((await analyzeActionVisualOutcome(action, after(frame([0, 0, 20, 18])))).kind).toBe(
			"fullScreenTransition",
		);
		let count = 0;
		const motion = sampled(() => frame([0, 4, 15, 6, (count++ % 2) * 255]));
		expect(await analyzeActionVisualOutcome(action, motion)).toMatchObject({
			kind: "fullScreenTransition",
			isSustainedMotion: true,
		});
	});
	it("distinguishes confirmed quiet from an unavailable decode", async () => {
		const sampler = sampled(() => blank);
		expect(await analyzeActionVisualOutcome(action, sampler)).toMatchObject({
			kind: "none",
			source: "frameDiff",
		});
		expect(sampler.sampleFrame).toHaveBeenCalledTimes(3);
		expect(
			(
				await analyzeActionVisualOutcome(
					action,
					sampled(() => null),
				)
			).source,
		).toBe("none");
	});
	it("shares the 96 attempts across action and idle sampling and analyzes at most 24 actions", async () => {
		const actions = Array.from({ length: 50 }, (_, i) => ({
			...action,
			timeMs: i * 3000 + 1000,
		}));
		const budget = new FrameBudget(),
			sampler = sampled(() => blank);
		const outcomes = await analyzeVisualOutcomes(actions, sampler, budget);
		expect(outcomes.size).toBe(24);
		expect(sampler.sampleFrame).toHaveBeenCalledTimes(72);
		await detectAutonomousVisualEvents(actions, outcomes, sampler, 200000, budget);
		expect(sampler.sampleFrame).toHaveBeenCalledTimes(96);
		await analyzeActionVisualOutcome(action, sampler, budget);
		expect(sampler.sampleFrame).toHaveBeenCalledTimes(96);
	});
	it("validates the popup against the baseline and both stability frames", async () => {
		const sampler = sampled((t) => (t < 1000 ? blank : popup));
		const [event] = await detectAutonomousVisualEvents([], new Map(), sampler, 4000);
		expect(event).toMatchObject({ timeMs: 1200, stableEndMs: 2350, coverage: 32 / 576 });
		expect(sampler.sampleFrame.mock.calls.flat()).toEqual([0, 1200, 1750, 2350, 2400]);
		for (const missing of [1750, 2350]) {
			expect(
				await detectAutonomousVisualEvents(
					[],
					new Map(),
					sampled((t) => (t === 1200 || (t > 1200 && t !== missing) ? popup : blank)),
					2601,
				),
			).toEqual([]);
		}
	});
	it("rejects a vanishing small popup even when under two percent of cells changed", async () => {
		const small = frame([10, 8, 5, 2]);
		expect(
			await detectAutonomousVisualEvents(
				[],
				new Map(),
				sampled((t) => (t === 1200 ? small : blank)),
				3000,
			),
		).toEqual([]);
	});
	it("skips idle gaps after playback and caps idle sampling at 24", async () => {
		const sampler = sampled(() => blank);
		const motion = await analyzeActionVisualOutcome(action, after(popup));
		await detectAutonomousVisualEvents(
			[action],
			new Map([[1000, { ...motion, isSustainedMotion: true }]]),
			sampler,
			10000,
		);
		expect(sampler.sampleFrame).not.toHaveBeenCalled();
		await detectAutonomousVisualEvents([], new Map(), sampler, 100000);
		expect(sampler.sampleFrame).toHaveBeenCalledTimes(24);
	});
	it("uses exact native rectangles, proximity, window boundaries and explicit transition flags", () => {
		const rect = { x: 0.15, y: 0.5, width: 0.15, height: 0.1 };
		const env = {
			timeMs: 1900,
			totalCoverage: 0.05,
			rects: [
				rect,
				{ ...rect, x: 0.32 },
				{ ...rect, x: 0.9, y: 0, width: 0.06, height: 0.02 },
			],
		};
		expect(analyzeDirtyRectOutcome([env], 1000, action.focus)).toMatchObject({
			source: "dirtyRects",
			kind: "localNearClick",
			bounds: { x: 0.15, width: expect.closeTo(0.32) },
		});
		expect(analyzeDirtyRectOutcome([env], 999, action.focus).kind).toBe("none");
		expect(
			analyzeDirtyRectOutcome([{ ...env, isFullScreenTransition: true }], 1000, action.focus)
				.kind,
		).toBe("fullScreenTransition");
		expect(
			analyzeDirtyRectOutcome([{ ...env, totalCoverage: 0.34 }], 1000, action.focus).kind,
		).toBe("fullScreenTransition");
		expect(
			analyzeDirtyRectOutcome(
				[env, { ...env, timeMs: 1100 }, { ...env, totalCoverage: 0.16, timeMs: 1450 }],
				1000,
				action.focus,
			),
		).toMatchObject({ kind: "fullScreenTransition", isSustainedMotion: true });
		// Fast <100ms UI updates land in the floored 100ms bucket (e.g. click at 1040ms -> bucket 1000ms).
		expect(
			analyzeDirtyRectOutcome([{ ...env, timeMs: 1000 }], 1040, action.focus),
		).toMatchObject({ source: "dirtyRects", kind: "localNearClick" });
	});
	it("serializes HTML video seeks, reuses its canvas and restores the playhead", async () => {
		let time = 0.1;
		const target = new EventTarget();
		const read = vi.fn(() => ({
			width: 1,
			height: 1,
			data: new Uint8ClampedArray([time * 100, 0, 0, 255]),
		}));
		const createElement = vi.fn(() => ({
			getContext: () => ({ drawImage: vi.fn(), getImageData: read }),
		}));
		const video = Object.assign(target, {
			duration: 2,
			paused: true,
			readyState: 2,
			seeking: false,
			ownerDocument: { createElement },
		});
		Object.defineProperty(video, "currentTime", {
			get: () => time,
			set: (v: number) => {
				time = v;
				queueMicrotask(() => target.dispatchEvent(new Event("seeked")));
			},
		});
		const sampler = createHtmlVideoFrameSampler(video as unknown as HTMLVideoElement, 1, 1);
		const frames = await Promise.all([sampler.sampleFrame(500), sampler.sampleFrame(1500)]);
		expect(frames.map((f) => f?.data[0])).toEqual([50, 150]);
		expect(time).toBe(0.1);
		expect(createElement).toHaveBeenCalledTimes(1);
	});
});

it("samples a detached source while the preview is playing", async () => {
	let seek = 0;
	const pixels = frame();
	const pause = vi.fn();
	const load = vi.fn();
	const removeAttribute = vi.fn();
	const decoder = Object.assign(new EventTarget(), {
		paused: true,
		duration: 4,
		readyState: 2,
		seeking: false,
		pause,
		load,
		removeAttribute,
	});
	let srcValue = "";
	Object.defineProperty(decoder, "src", {
		get: () => srcValue,
		set: (v: string) => {
			srcValue = v;
			if (v) queueMicrotask(() => decoder.dispatchEvent(new Event("loadedmetadata")));
		},
	});
	Object.defineProperty(decoder, "currentTime", {
		get: () => seek,
		set: (v: number) => {
			seek = v;
			queueMicrotask(() => decoder.dispatchEvent(new Event("seeked")));
		},
	});
	const drawImage = vi.fn();
	const canvas = {
		width: 32,
		height: 18,
		getContext: () => ({ drawImage, getImageData: () => pixels }),
	};
	const ownerDocument = {
		createElement: (name: string) => (name === "video" ? decoder : canvas),
	};
	Object.assign(decoder, { ownerDocument });
	const preview = {
		currentTime: 3,
		paused: false,
		currentSrc: "movie",
		ownerDocument,
	} as unknown as HTMLVideoElement;
	const sampler = createHtmlVideoFrameSampler(preview, 32, 18, { isolated: true });
	expect(await sampler.sampleFrame(1500)).toBe(pixels);
	expect(drawImage).toHaveBeenCalledWith(decoder, 0, 0, 32, 18);
	expect(preview.currentTime).toBe(3);
	expect(seek).toBe(1.5);
	sampler.dispose?.();
	expect(pause).toHaveBeenCalledOnce();
	expect(removeAttribute).toHaveBeenCalledWith("src");
	expect(load).toHaveBeenCalledOnce();
	expect(canvas.width).toBe(0);
	expect(canvas.height).toBe(0);
	expect(await sampler.sampleFrame(2000)).toBeNull();
});

it("halts FrameBudget sampling immediately when AbortSignal aborts", async () => {
	const controller = new AbortController();
	const sampler = { sampleFrame: vi.fn(async () => frame()) };
	const budget = new FrameBudget(controller.signal);
	controller.abort();
	expect(budget.remaining).toBe(0);
	expect(await budget.sample(sampler, 100)).toBeNull();
	expect(sampler.sampleFrame).not.toHaveBeenCalled();
});
