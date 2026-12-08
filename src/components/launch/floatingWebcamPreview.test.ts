import { describe, expect, it } from "vitest";

import {
	DEFAULT_WEBCAM_PREVIEW_APPEARANCE,
	DEFAULT_WEBCAM_PREVIEW_SIZE,
	getWebcamPreviewBorderRadius,
	getWebcamPreviewDisplaySize,
	getWebcamPreviewSizePreset,
	parseWebcamPreviewAppearance,
	parseWebcamPreviewSize,
	resizeWebcamPreview,
	resizeWebcamPreviewToPreset,
	shouldShowRecordingWebcamPreview,
	shouldStreamHudWebcamPreview,
} from "./floatingWebcamPreview";

describe("shouldShowRecordingWebcamPreview", () => {
	const visibleInputs = {
		webcamEnabled: true,
		floatingPreviewRequested: true,
		recordingPreviewActive: true,
	};

	it("shows the floating preview while recording or counting down", () => {
		expect(shouldShowRecordingWebcamPreview(visibleInputs)).toBe(true);
	});

	it("hides the floating preview while the HUD is idle", () => {
		expect(
			shouldShowRecordingWebcamPreview({ ...visibleInputs, recordingPreviewActive: false }),
		).toBe(false);
	});

	it("respects the webcam toggle and the user preference", () => {
		expect(shouldShowRecordingWebcamPreview({ ...visibleInputs, webcamEnabled: false })).toBe(
			false,
		);
		expect(
			shouldShowRecordingWebcamPreview({ ...visibleInputs, floatingPreviewRequested: false }),
		).toBe(false);
	});
});

describe("shouldStreamHudWebcamPreview", () => {
	const idleInputs = {
		editorMode: false,
		hudWindowVisible: true,
		webcamEnabled: true,
		showRecordingWebcamPreview: false,
		webcamSettingsPreviewOpen: false,
	};

	it("does not hold the camera while the HUD is idle with the webcam enabled", () => {
		expect(shouldStreamHudWebcamPreview(idleInputs)).toBe(false);
	});

	it("streams for the floating preview or the open webcam settings", () => {
		expect(
			shouldStreamHudWebcamPreview({ ...idleInputs, showRecordingWebcamPreview: true }),
		).toBe(true);
		expect(
			shouldStreamHudWebcamPreview({ ...idleInputs, webcamSettingsPreviewOpen: true }),
		).toBe(true);
	});

	it("stops streaming while the HUD is hidden or an editor owns the session", () => {
		const streaming = { ...idleInputs, showRecordingWebcamPreview: true };
		expect(shouldStreamHudWebcamPreview({ ...streaming, hudWindowVisible: false })).toBe(false);
		expect(shouldStreamHudWebcamPreview({ ...streaming, editorMode: true })).toBe(false);
		expect(shouldStreamHudWebcamPreview({ ...streaming, webcamEnabled: false })).toBe(false);
	});
});

describe("parseWebcamPreviewSize", () => {
	it("restores a stored size clamped to the allowed range", () => {
		expect(parseWebcamPreviewSize('{"width":200,"height":150}')).toEqual({
			width: 200,
			height: 150,
		});
		expect(parseWebcamPreviewSize('{"width":10,"height":9000}')).toEqual({
			width: 120,
			height: 480,
		});
	});

	it("falls back to the default size for missing or corrupt values", () => {
		for (const stored of [null, "", "not json", "null", '{"width":"big"}']) {
			expect(parseWebcamPreviewSize(stored)).toEqual(DEFAULT_WEBCAM_PREVIEW_SIZE);
		}
	});
});

describe("resizeWebcamPreview", () => {
	const viewport = { width: 1440, height: 900 };
	const start = { left: 1000, top: 400, right: 1288, bottom: 688 };

	it("grows from the top-left corner without moving the anchored bottom-right edge", () => {
		expect(resizeWebcamPreview("nw", start, -50, -20, viewport)).toEqual({
			width: 338,
			height: 308,
			shiftX: 0,
			shiftY: 0,
		});
	});

	it("shifts the offset when resizing from the bottom-right so the top-left stays put", () => {
		expect(resizeWebcamPreview("se", start, -100, -60, viewport)).toEqual({
			width: 188,
			height: 228,
			shiftX: -100,
			shiftY: -60,
		});
	});

	it("enforces the minimum and maximum size", () => {
		expect(resizeWebcamPreview("ne", start, -1000, 1000, viewport)).toMatchObject({
			width: 120,
			height: 120,
		});
		expect(resizeWebcamPreview("sw", start, -1000, 1000, viewport)).toMatchObject({
			width: 480,
			height: 480,
		});
	});

	it("never pushes the dragged edge past the viewport", () => {
		const nearCorner = { left: 20, top: 30, right: 308, bottom: 318 };
		expect(resizeWebcamPreview("nw", nearCorner, -100, -100, viewport)).toMatchObject({
			width: 308,
			height: 318,
		});
		const nearEdge = { left: 1300, top: 700, right: 1420, bottom: 820 };
		expect(resizeWebcamPreview("se", nearEdge, 200, 200, viewport)).toMatchObject({
			width: 140,
			height: 200,
		});
	});

	it("keeps a circle square, following the axis the pointer moved further along", () => {
		expect(resizeWebcamPreview("nw", start, -60, -10, viewport, true)).toEqual({
			width: 348,
			height: 348,
			shiftX: 0,
			shiftY: 0,
		});
		expect(resizeWebcamPreview("se", start, 5, -40, viewport, true)).toEqual({
			width: 248,
			height: 248,
			shiftX: -40,
			shiftY: -40,
		});
	});

	it("keeps a circle square when one axis reaches the viewport", () => {
		const nearTop = { left: 600, top: 20, right: 888, bottom: 308 };
		expect(resizeWebcamPreview("nw", nearTop, -150, -10, viewport, true)).toMatchObject({
			width: 308,
			height: 308,
		});
	});
});

describe("parseWebcamPreviewAppearance", () => {
	it("defaults to the previous mirrored rounded preview", () => {
		for (const stored of [null, "", "not json", "null", "42"]) {
			expect(parseWebcamPreviewAppearance(stored)).toEqual({
				shape: "rounded",
				mirrored: true,
			});
		}
	});

	it("restores stored choices and replaces invalid fields with defaults", () => {
		expect(parseWebcamPreviewAppearance('{"shape":"circle","mirrored":false}')).toEqual({
			shape: "circle",
			mirrored: false,
		});
		expect(parseWebcamPreviewAppearance('{"shape":"hexagon","mirrored":"no"}')).toEqual(
			DEFAULT_WEBCAM_PREVIEW_APPEARANCE,
		);
		expect(parseWebcamPreviewAppearance('{"shape":"square"}')).toEqual({
			shape: "square",
			mirrored: true,
		});
	});
});

describe("getWebcamPreviewDisplaySize", () => {
	it("draws a circle square using the smaller side", () => {
		expect(getWebcamPreviewDisplaySize({ width: 300, height: 200 }, "circle")).toEqual({
			width: 200,
			height: 200,
		});
	});

	it("keeps the remembered size for the other shapes", () => {
		const size = { width: 300, height: 200 };
		expect(getWebcamPreviewDisplaySize(size, "rounded")).toBe(size);
		expect(getWebcamPreviewDisplaySize(size, "square")).toBe(size);
	});
});

describe("webcam preview size presets", () => {
	it("recognises the active preset only for exact square sizes", () => {
		expect(getWebcamPreviewSizePreset(DEFAULT_WEBCAM_PREVIEW_SIZE)).toBe("medium");
		expect(getWebcamPreviewSizePreset({ width: 192, height: 192 })).toBe("small");
		expect(getWebcamPreviewSizePreset({ width: 416, height: 416 })).toBe("large");
		expect(getWebcamPreviewSizePreset({ width: 416, height: 300 })).toBeNull();
		expect(getWebcamPreviewSizePreset({ width: 250, height: 250 })).toBeNull();
	});

	it("applies a preset within the room left of and above the anchor", () => {
		expect(resizeWebcamPreviewToPreset("large")).toEqual({ width: 416, height: 416 });
		expect(resizeWebcamPreviewToPreset("large", { right: 1400, bottom: 860 })).toEqual({
			width: 416,
			height: 416,
		});
		expect(resizeWebcamPreviewToPreset("large", { right: 300, bottom: 350 })).toEqual({
			width: 300,
			height: 350,
		});
		expect(resizeWebcamPreviewToPreset("small", { right: 300, bottom: 350 })).toEqual({
			width: 192,
			height: 192,
		});
	});
});

describe("getWebcamPreviewBorderRadius", () => {
	it("matches the previous 24px corners at the default size", () => {
		expect(getWebcamPreviewBorderRadius("rounded", DEFAULT_WEBCAM_PREVIEW_SIZE)).toBe("24px");
	});

	it("scales rounded corners with the shorter side", () => {
		expect(getWebcamPreviewBorderRadius("rounded", { width: 480, height: 192 })).toBe("16px");
	});

	it("uses a full radius for circles and none for squares", () => {
		expect(getWebcamPreviewBorderRadius("circle", { width: 200, height: 200 })).toBe("50%");
		expect(getWebcamPreviewBorderRadius("square", { width: 200, height: 200 })).toBe("0px");
	});
});
