import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VisionAnalyzeResult } from "../../../../shared/ipc/contract/vision";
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
	it("samples the video at bounded resolution, skips a failed draw and restores playback", async () => {
		const { analyzeVisionFrames } = stubVision();
		const video = Object.assign(new EventTarget(), {
			videoWidth: 2560,
			videoHeight: 1440,
			paused: false,
			pause: vi.fn(),
			play: vi.fn(async () => {}),
			duration: 6,
			readyState: 2,
			seeking: false,
		});
		let time = 3.2;
		const seeks: number[] = [];
		Object.defineProperty(video, "currentTime", {
			get: () => time,
			set: (t: number) => {
				seeks.push(t);
				time = t;
				queueMicrotask(() => video.dispatchEvent(new Event("seeked")));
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
		vi.stubGlobal("document", { createElement: () => canvas });
		const result = await render({
			...base,
			videoElement: video as unknown as HTMLVideoElement,
			fastVision: false,
		}).runEditorialAiZoom();
		expect(result?.visionAvailable).toBe(true);
		expect(analyzeVisionFrames).toHaveBeenCalledWith(
			expect.objectContaining({
				fast: false,
				frames: [{ timeMs: 1750, imageDataUrl: image }],
			}),
		);
		expect(seeks).toEqual([1.7, 1.75, 3.2]);
		expect(canvas).toMatchObject({ width: 1280, height: 720 });
		expect(canvas.toDataURL).toHaveBeenCalledWith("image/jpeg", 0.82);
		expect(video.play).toHaveBeenCalledOnce();
	});
});

it("restores a stalled video seek and completes with speech-only planning", async () => {
	vi.useFakeTimers();
	try {
		const { analyzeVisionFrames } = stubVision();
		const video = Object.assign(new EventTarget(), {
			currentTime: 3.2,
			duration: 6,
			paused: true,
			videoWidth: 100,
			videoHeight: 100,
			readyState: 2,
			pause: vi.fn(),
			play: vi.fn(),
		});
		vi.stubGlobal("document", {
			createElement: () => ({ getContext: () => ({ drawImage: vi.fn() }) }),
		});
		const run = render({
			...base,
			maxVisionKeyframes: 1,
			videoElement: video as unknown as HTMLVideoElement,
		}).runEditorialAiZoom();
		await vi.runAllTimersAsync();
		expect(await run).toMatchObject({ visionAvailable: false, speechPacedCount: 1 });
		expect(video.currentTime).toBe(3.2);
		expect(video.play).not.toHaveBeenCalled();
		expect(analyzeVisionFrames).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});
