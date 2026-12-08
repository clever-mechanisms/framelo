import { describe, expect, it } from "vitest";
import { createProjectData, normalizeProjectEditor } from "@/lib/project/projectPersistence";
import {
	DEFAULT_FRAME_BORDER,
	DEFAULT_FRAME_SHADOW,
	getFrameBorderColorNumber,
	isFrameBorderVisible,
	normalizeFrameBorder,
	normalizeFrameShadow,
} from "./frameStyle";

describe("normalizeFrameBorder", () => {
	it("gives projects without a border the default, which is off", () => {
		expect(normalizeFrameBorder(undefined)).toEqual(DEFAULT_FRAME_BORDER);
		expect(normalizeFrameBorder(null)).toEqual(DEFAULT_FRAME_BORDER);
		expect(normalizeFrameBorder("thick")).toEqual(DEFAULT_FRAME_BORDER);
		expect(DEFAULT_FRAME_BORDER.enabled).toBe(false);
	});

	it("keeps valid fields and repairs the rest field by field", () => {
		expect(
			normalizeFrameBorder({ enabled: true, width: 40, color: "#0f0", opacity: -1 }),
		).toEqual({ enabled: true, width: 10, color: "#00FF00", opacity: 0 });
		expect(
			normalizeFrameBorder({ enabled: "yes", width: Number.NaN, color: "red", opacity: 0.4 }),
		).toEqual({ ...DEFAULT_FRAME_BORDER, opacity: 0.4 });
		expect(normalizeFrameBorder({ enabled: true, width: 0 }).width).toBe(0.5);
	});
});

describe("normalizeFrameShadow", () => {
	it("gives projects without shadow detail the plain slider look", () => {
		expect(normalizeFrameShadow(undefined)).toEqual(DEFAULT_FRAME_SHADOW);
	});

	it("clamps each multiplier to 0..2", () => {
		expect(normalizeFrameShadow({ size: 3, opacity: -1, blur: 0.5 })).toEqual({
			size: 2,
			opacity: 0,
			blur: 0.5,
		});
	});
});

describe("frame border helpers", () => {
	it("only shows an enabled border with width and opacity", () => {
		expect(isFrameBorderVisible(undefined)).toBe(false);
		expect(isFrameBorderVisible(DEFAULT_FRAME_BORDER)).toBe(false);
		expect(isFrameBorderVisible({ ...DEFAULT_FRAME_BORDER, enabled: true })).toBe(true);
		expect(isFrameBorderVisible({ ...DEFAULT_FRAME_BORDER, enabled: true, opacity: 0 })).toBe(
			false,
		);
	});

	it("converts the hex color for Pixi fills", () => {
		expect(getFrameBorderColorNumber({ ...DEFAULT_FRAME_BORDER, color: "#2563EB" })).toBe(
			0x2563eb,
		);
		expect(getFrameBorderColorNumber({ ...DEFAULT_FRAME_BORDER, color: "nope" })).toBe(
			0xffffff,
		);
	});
});

describe("frame style in .framelo projects", () => {
	it("opens projects saved before borders with no border and the plain shadow", () => {
		const editor = normalizeProjectEditor({ shadowIntensity: 0.4, borderRadius: 12 });

		expect(editor.frameBorder).toEqual(DEFAULT_FRAME_BORDER);
		expect(editor.frameShadow).toEqual(DEFAULT_FRAME_SHADOW);
		expect(editor.shadowIntensity).toBe(0.4);
		expect(editor.borderRadius).toBe(12);
	});

	it("round-trips border and shadow detail through a saved project", () => {
		const frameBorder = { enabled: true, width: 3.5, color: "#112233", opacity: 0.6 };
		const frameShadow = { size: 1.5, opacity: 0.8, blur: 0.25 };
		const saved = JSON.parse(
			JSON.stringify(
				createProjectData(
					"file:///recording.mp4",
					normalizeProjectEditor({ frameBorder, frameShadow }),
				),
			),
		);

		const reopened = normalizeProjectEditor(saved.editor);
		expect(reopened.frameBorder).toEqual(frameBorder);
		expect(reopened.frameShadow).toEqual(frameShadow);
	});
});
