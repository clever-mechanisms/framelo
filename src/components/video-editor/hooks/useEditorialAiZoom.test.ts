import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VisionAnalyzeResult } from "../../../../shared/ipc/contract/vision";
import { installMinimalDom } from "../testing/minimalDom";
import {
	selectEditorialKeyframeTimes,
	type UseEditorialAiZoomParams,
	type UseEditorialAiZoomResult,
	useEditorialAiZoom,
} from "./useEditorialAiZoom";

const base: UseEditorialAiZoomParams = {
	totalMs: 6000,
	zoomRegions: [
		{ id: "existing", startMs: 1500, endMs: 1900, depth: 3, focus: { cx: 0.5, cy: 0.5 } },
	],
	captionCues: [{ id: "cue", startMs: 1200, endMs: 2300, text: "click Export" }],
};
const image = "data:image/jpeg;base64,AQI=";
function render(params: UseEditorialAiZoomParams) {
	let controller: UseEditorialAiZoomResult | undefined;
	function Probe() {
		controller = useEditorialAiZoom(params);
		return null;
	}
	renderToStaticMarkup(createElement(Probe));
	if (!controller) throw new Error("Missing controller");
	return controller;
}
function stubVision() {
	const analyzeVisionFrames = vi.fn(
		async (_request: { requestId?: string }): Promise<VisionAnalyzeResult> => ({
			success: true,
			available: true,
			frames: [
				{
					timeMs: 1750,
					width: 400,
					height: 300,
					textBlocks: [
						{
							text: "Export",
							confidence: 0.99,
							rect: { x: 0.51, y: 0.49, width: 0.08, height: 0.04 },
						},
					],
					rectangles: [],
				},
			],
		}),
	);
	const cancelVisionAnalysis = vi.fn(async () => ({ success: true, canceled: true }));
	vi.stubGlobal("window", { electronAPI: { analyzeVisionFrames, cancelVisionAnalysis } });
	return { analyzeVisionFrames, cancelVisionAnalysis };
}
afterEach(() => vi.unstubAllGlobals());

describe("editorial zoom keyframes", () => {
	it("deduplicates, prioritizes narrated actions and caps the budget", () => {
		const options = {
			...base,
			captionCues: [
				...base.captionCues,
				{ id: "later", startMs: 5200, endMs: 5800, text: "look here" },
			],
			zoomRegions: [...base.zoomRegions, ...base.zoomRegions],
		};
		expect(selectEditorialKeyframeTimes(options)).toEqual([1700, 1750, 5500]);
		expect(selectEditorialKeyframeTimes({ ...options, maxVisionKeyframes: 2 })).toEqual([
			1750, 5500,
		]);
		expect(selectEditorialKeyframeTimes({ ...options, maxVisionKeyframes: 0 })).toEqual([]);
	});
	it("spreads a limited budget across a long take, including its end", () => {
		const regions = Array.from({ length: 20 }, (_, i) => ({
			...base.zoomRegions[0],
			startMs: i * 500,
			endMs: i * 500 + 100,
		}));
		expect(
			selectEditorialKeyframeTimes({
				...base,
				captionCues: [],
				zoomRegions: regions,
				maxVisionKeyframes: 3,
			}),
		).toEqual([50, 3050, 6000]);
	});
});

describe("editorial zoom controller", () => {
	it("runs only by request and applies ordinary ZoomRegions alongside the summary", async () => {
		const { analyzeVisionFrames } = stubVision();
		const onApplyZoomRegions = vi.fn();
		const captureFrameAtMs = vi.fn(async () => image);
		const controller = render({ ...base, onApplyZoomRegions, captureFrameAtMs });
		expect(controller).toMatchObject({
			progress: { phase: "idle" },
			isAnalyzing: false,
			lastSummary: null,
		});
		expect(captureFrameAtMs).not.toHaveBeenCalled();
		const summary = await controller.runEditorialAiZoom();
		expect(summary).toMatchObject({
			visionAvailable: true,
			ocrMatchedCount: 1,
			totalRegions: 1,
			regions: [{ matchedLabel: "Export", mode: "manual", startMs: 1200, endMs: 2420 }],
		});
		expect(analyzeVisionFrames).toHaveBeenCalledWith({
			requestId: expect.any(String),
			fast: true,
			frames: [
				{ timeMs: 1700, imageDataUrl: image },
				{ timeMs: 1750, imageDataUrl: image },
			],
		});
		const [regions, applied] = onApplyZoomRegions.mock.calls[0];
		expect(regions[0]).not.toHaveProperty("provenance");
		expect(regions[0]).not.toHaveProperty("matchedLabel");
		expect(applied).toBe(summary);
	});
	it("falls back to speech pacing on unavailable IPC or unreadable frames", async () => {
		const { analyzeVisionFrames } = stubVision();
		analyzeVisionFrames.mockResolvedValue({
			available: false,
			success: false,
			frames: [],
			reason: "unsupported-platform",
		});
		const params = { ...base, captureFrameAtMs: async () => image };
		const result = await render(params).runEditorialAiZoom();
		expect(result).toMatchObject({
			visionAvailable: false,
			visionReason: "unsupported-platform",
			speechPacedCount: 1,
		});
		analyzeVisionFrames.mockClear();
		expect(
			await render({
				...base,
				captureFrameAtMs: async () => {
					throw Error("bad frame");
				},
			}).runEditorialAiZoom(),
		).toMatchObject({ visionAvailable: false, totalRegions: 1 });
		expect(await render(base).runEditorialAiZoom()).toMatchObject({ visionAvailable: false });
		expect(analyzeVisionFrames).not.toHaveBeenCalled();
		vi.stubGlobal("window", {});
		expect(await render(params).runEditorialAiZoom()).toMatchObject({
			visionAvailable: false,
			speechPacedCount: 1,
		});
	});
	it("cancels outstanding IPC and only applies the replacement run", async () => {
		const { analyzeVisionFrames, cancelVisionAnalysis } = stubVision();
		let finish = (_: VisionAnalyzeResult) => {};
		analyzeVisionFrames.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				}),
		);
		const apply = vi.fn();
		const controller = render({
			...base,
			captureFrameAtMs: async () => image,
			onApplyZoomRegions: apply,
		});
		const old = controller.runEditorialAiZoom();
		await vi.waitFor(() => expect(analyzeVisionFrames).toHaveBeenCalledTimes(1));
		const replacement = await controller.runEditorialAiZoom({ enableOcrLabelFraming: false });
		expect(cancelVisionAnalysis).toHaveBeenCalledWith(
			analyzeVisionFrames.mock.calls[0][0].requestId,
		);
		expect(await old).toBeNull();
		finish({ success: true, available: true, frames: [] });
		expect(replacement).toMatchObject({ ocrMatchedCount: 0 });
		expect(apply).toHaveBeenCalledTimes(1);
	});
	it("cancels during sampling even if a custom decoder has not returned", async () => {
		const { analyzeVisionFrames } = stubVision();
		const apply = vi.fn();
		const captureFrameAtMs = vi.fn(() => new Promise<string>(() => {}));
		const controller = render({ ...base, captureFrameAtMs, onApplyZoomRegions: apply });
		const pending = controller.runEditorialAiZoom();
		expect(captureFrameAtMs).toHaveBeenCalled();
		controller.cancel();
		expect(await pending).toBeNull();
		expect(apply).not.toHaveBeenCalled();
		expect(analyzeVisionFrames).not.toHaveBeenCalled();
	});
	it("samples via an isolated detached video in mapped source time, leaves live preview untouched, and disposes decoder", async () => {
		const { analyzeVisionFrames } = stubVision();
		const preview = {
			currentSrc: "framelo-media://local/demo.mp4",
			videoWidth: 2560,
			videoHeight: 1440,
			paused: false,
			currentTime: 3.2,
			pause: vi.fn(),
			play: vi.fn(async () => {}),
		};
		const pause = vi.fn();
		const load = vi.fn();
		const removeAttribute = vi.fn();
		const decoder = Object.assign(new EventTarget(), {
			videoWidth: 2560,
			videoHeight: 1440,
			paused: true,
			duration: 20,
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
		let time = 0;
		const seeks: number[] = [];
		Object.defineProperty(decoder, "currentTime", {
			get: () => time,
			set: (t: number) => {
				seeks.push(t);
				time = t;
				queueMicrotask(() => decoder.dispatchEvent(new Event("seeked")));
			},
		});
		const drawImage = vi.fn().mockImplementationOnce(() => {
			throw Error("unavailable");
		});
		const canvas = {
			width: 0,
			height: 0,
			getContext: () => ({ drawImage }),
			toDataURL: vi.fn(() => image),
		};
		vi.stubGlobal("document", {
			createElement: (tag: string) => (tag === "video" ? decoder : canvas),
		});
		const result = await render({
			...base,
			videoElement: preview as unknown as HTMLVideoElement,
			mapTimeToSourceMs: (timelineMs) => timelineMs * 2 + 1000,
			fastVision: false,
		}).runEditorialAiZoom();
		expect(result?.visionAvailable).toBe(true);
		expect(analyzeVisionFrames).toHaveBeenCalledWith(
			expect.objectContaining({
				fast: false,
				frames: [{ timeMs: 1750, imageDataUrl: image }],
			}),
		);
		expect(seeks).toEqual([4.4, 4.5]);
		expect(preview.pause).not.toHaveBeenCalled();
		expect(preview.play).not.toHaveBeenCalled();
		expect(preview.currentTime).toBe(3.2);
		expect(pause).toHaveBeenCalledOnce();
		expect(removeAttribute).toHaveBeenCalledWith("src");
		expect(load).toHaveBeenCalledOnce();
		expect(canvas.width).toBe(0);
		expect(canvas.height).toBe(0);
		expect(canvas.toDataURL).toHaveBeenCalledWith("image/jpeg", 0.82);
	});

	it("cancels an in-flight run without overwriting when zoomRegions change mid-analysis", async () => {
		const dom = installMinimalDom();
		const { analyzeVisionFrames, cancelVisionAnalysis } = stubVision();
		let finish = (_: VisionAnalyzeResult) => {};
		analyzeVisionFrames.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				}),
		);
		const apply = vi.fn();
		const root = createRoot(dom.container as unknown as HTMLElement);
		let controller!: UseEditorialAiZoomResult;
		function Probe({ params }: { params: UseEditorialAiZoomParams }) {
			controller = useEditorialAiZoom(params);
			return null;
		}
		try {
			const initial: UseEditorialAiZoomParams = {
				...base,
				captureFrameAtMs: async () => image,
				onApplyZoomRegions: apply,
			};
			act(() => root.render(createElement(Probe, { params: initial })));
			const pending = controller.runEditorialAiZoom();
			await vi.waitFor(() => expect(analyzeVisionFrames).toHaveBeenCalledTimes(1));
			act(() =>
				root.render(
					createElement(Probe, {
						params: { ...initial, zoomRegions: [] },
					}),
				),
			);
			expect(cancelVisionAnalysis).toHaveBeenCalledOnce();
			finish({ success: true, available: true, frames: [] });
			expect(await pending).toBeNull();
			expect(apply).not.toHaveBeenCalled();
		} finally {
			act(() => root.unmount());
			dom.cleanup();
		}
	});
});

it("disposes a stalled detached decoder and completes with speech-only planning", async () => {
	vi.useFakeTimers();
	try {
		const { analyzeVisionFrames } = stubVision();
		const preview = {
			currentSrc: "framelo-media://local/demo.mp4",
			currentTime: 3.2,
			paused: true,
			videoWidth: 100,
			videoHeight: 100,
			pause: vi.fn(),
			play: vi.fn(),
		};
		const load = vi.fn();
		const decoder = Object.assign(new EventTarget(), {
			currentTime: 0,
			duration: 6,
			paused: true,
			videoWidth: 100,
			videoHeight: 100,
			readyState: 2,
			pause: vi.fn(),
			load,
			removeAttribute: vi.fn(),
		});
		Object.defineProperty(decoder, "src", {
			set: (v: string) => {
				if (v) queueMicrotask(() => decoder.dispatchEvent(new Event("loadedmetadata")));
			},
		});
		vi.stubGlobal("document", {
			createElement: (tag: string) =>
				tag === "video"
					? decoder
					: { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }) },
		});
		const run = render({
			...base,
			maxVisionKeyframes: 1,
			videoElement: preview as unknown as HTMLVideoElement,
		}).runEditorialAiZoom();
		await vi.runAllTimersAsync();
		expect(await run).toMatchObject({ visionAvailable: false, speechPacedCount: 1 });
		expect(preview.currentTime).toBe(3.2);
		expect(preview.pause).not.toHaveBeenCalled();
		expect(load).toHaveBeenCalledOnce();
		expect(analyzeVisionFrames).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});
