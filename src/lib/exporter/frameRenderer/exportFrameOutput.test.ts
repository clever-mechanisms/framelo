import { afterEach, describe, expect, it, vi } from "vitest";
import { createSceneCameraState } from "@/lib/scene/camera/sceneCamera";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";

vi.mock("../annotationRenderer", () => ({
	renderAnnotations: vi.fn(async () => undefined),
}));

import { renderAnnotations } from "../annotationRenderer";
import { ExportFrameOutput } from "./exportFrameOutput";

function createMockCanvas() {
	const context = {
		clearRect: vi.fn(),
		drawImage: vi.fn(),
		getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(0) })),
		imageSmoothingEnabled: true,
		imageSmoothingQuality: "high",
	};
	return { width: 0, height: 0, getContext: vi.fn(() => context), context };
}

const blurAnnotation = {
	id: "blur-1",
	startMs: 0,
	endMs: 1000,
	type: "blur",
	content: "",
	position: { x: 10, y: 10 },
	size: { width: 20, height: 20 },
	zIndex: 1,
	blurIntensity: 20,
} as AnnotationRegion;

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("ExportFrameOutput blur annotations", () => {
	it("uses a composited canvas and disables pixel readback when blur post-processing is active", async () => {
		vi.stubGlobal("document", { createElement: vi.fn(() => createMockCanvas()) });
		const output = new ExportFrameOutput([blurAnnotation], 1920, 1080);
		const sceneCanvas = createMockCanvas() as unknown as HTMLCanvasElement;

		expect(output.hasActiveBlurAnnotations(500)).toBe(true);
		await output.composeBlurAnnotations(
			sceneCanvas,
			500,
			1,
			{ imageCache: new Map() },
			createSceneCameraState(),
			undefined,
		);

		expect(renderAnnotations).toHaveBeenCalledTimes(1);
		expect(output.getCanvas(sceneCanvas)).not.toBe(sceneCanvas);
	});
});
