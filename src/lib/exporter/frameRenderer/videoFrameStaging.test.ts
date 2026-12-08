import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VideoFrameStager } from "./videoFrameStaging";

function createMockCanvas() {
	const context = {
		clearRect: vi.fn(),
		drawImage: vi.fn(),
		imageSmoothingEnabled: true,
		imageSmoothingQuality: "high",
	};
	return { width: 0, height: 0, getContext: vi.fn(() => context), context };
}

describe("VideoFrameStager webcam frames", () => {
	let canvases: ReturnType<typeof createMockCanvas>[];

	beforeEach(() => {
		canvases = [];
		vi.stubGlobal("document", {
			createElement: vi.fn(() => {
				const canvas = createMockCanvas();
				canvases.push(canvas);
				return canvas;
			}),
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	const frame = {
		displayWidth: 320,
		displayHeight: 180,
		timestamp: 0,
	} as VideoFrame;

	it("stages webcam video frames on WebGPU instead of using retained frame uploads", () => {
		const stager = new VideoFrameStager("webgpu");

		const result = stager.stageForTexture(frame, "webcam", 640, 360);

		expect(canvases).toHaveLength(1);
		expect(result).toBe(canvases[0]);
		expect(canvases[0].context.drawImage).toHaveBeenCalledWith(frame, 0, 0, 320, 180);
	});

	it("uses staging canvas instead of recursing when WebGPU frame retention fails", () => {
		vi.stubGlobal(
			"VideoFrame",
			class {
				constructor() {
					throw new Error("retain failed");
				}
			},
		);
		const stager = new VideoFrameStager("webgpu");

		const result = stager.stageForTexture(frame, "webcam", 640, 360);

		expect(result).toBe(canvases[0]);
		expect(canvases[0].context.drawImage).toHaveBeenCalledWith(frame, 0, 0, 320, 180);
	});
});
