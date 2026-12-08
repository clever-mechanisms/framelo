import { describe, expect, it } from "vitest";
import { DEFAULT_WEBCAM_OVERLAY } from "@/lib/scene/model/webcam";
import {
	getWebcamShape,
	resetWebcamStyle,
	scaleWebcamSize,
	WEBCAM_SHAPE_ROUNDNESS,
} from "./cameraShape";

describe("camera shape", () => {
	it("maps roundness onto the three shape buttons", () => {
		expect(getWebcamShape(100)).toBe("circle");
		expect(getWebcamShape(0)).toBe("square");
		expect(getWebcamShape(69)).toBe("rounded");
		expect(getWebcamShape(Number.NaN)).toBe("circle");
		for (const [shape, roundness] of Object.entries(WEBCAM_SHAPE_ROUNDNESS)) {
			expect(getWebcamShape(roundness)).toBe(shape);
		}
	});

	it("scales the camera without changing its proportions", () => {
		expect(scaleWebcamSize(40, 40, 60)).toEqual({ width: 60, size: 60, height: 60 });
		expect(scaleWebcamSize(40, 20, 80)).toEqual({ width: 80, size: 80, height: 40 });
		// Height stays inside the slider range.
		expect(scaleWebcamSize(20, 60, 50)).toEqual({ width: 50, size: 50, height: 100 });
		expect(scaleWebcamSize(40, 20, 12)).toEqual({ width: 12, size: 12, height: 10 });
	});

	it("resets the style but keeps the linked footage and visibility", () => {
		const current = {
			...DEFAULT_WEBCAM_OVERLAY,
			enabled: true,
			sourcePath: "/recordings/screen.webcam.mp4",
			timeOffsetMs: 120,
			roundness: 0,
			width: 80,
			positionPreset: "top-left" as const,
		};
		const reset = resetWebcamStyle(current, DEFAULT_WEBCAM_OVERLAY);
		expect(reset).toMatchObject({
			enabled: true,
			sourcePath: "/recordings/screen.webcam.mp4",
			timeOffsetMs: 120,
			roundness: DEFAULT_WEBCAM_OVERLAY.roundness,
			width: DEFAULT_WEBCAM_OVERLAY.width,
			positionPreset: DEFAULT_WEBCAM_OVERLAY.positionPreset,
		});
	});
});
