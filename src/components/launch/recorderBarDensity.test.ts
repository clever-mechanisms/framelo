import { describe, expect, it } from "vitest";
import {
	chooseRecorderBarDensity,
	getRecorderBarLabelWidth,
	RECORDER_BAR_LABEL_GAP,
} from "./recorderBarDensity";

const labels = [
	{ kind: "source" as const, naturalWidth: 300 },
	{ kind: "choice" as const, naturalWidth: 50 },
	{ kind: "device" as const, naturalWidth: 150 },
	{ kind: "toggle" as const, naturalWidth: 90 },
	{ kind: "status" as const, naturalWidth: 70 },
	{ kind: "value" as const, naturalWidth: 16 },
];
const GAP = RECORDER_BAR_LABEL_GAP;

describe("getRecorderBarLabelWidth", () => {
	it("caps labels at their density's width and drops hidden ones", () => {
		expect(getRecorderBarLabelWidth("device", "full", 150)).toBe(120 + GAP);
		expect(getRecorderBarLabelWidth("device", "full", 60)).toBe(60 + GAP);
		expect(getRecorderBarLabelWidth("device", "minimal", 150)).toBe(0);
		expect(getRecorderBarLabelWidth("toggle", "compact", 90)).toBe(90 + GAP);
		expect(getRecorderBarLabelWidth("toggle", "tight", 90)).toBe(0);
		expect(getRecorderBarLabelWidth("value", "minimal", 16)).toBe(16 + GAP);
	});

	it("narrows names before toggle labels go", () => {
		expect(getRecorderBarLabelWidth("source", "condensed", 300)).toBe(112 + GAP);
		expect(getRecorderBarLabelWidth("choice", "condensed", 90)).toBe(72 + GAP);
		expect(getRecorderBarLabelWidth("toggle", "condensed", 90)).toBe(90 + GAP);
		expect(getRecorderBarLabelWidth("device", "condensed", 150)).toBe(96 + GAP);
	});

	it("only drops toggle labels at tight: device names keep their compact width", () => {
		expect(getRecorderBarLabelWidth("device", "tight", 150)).toBe(
			getRecorderBarLabelWidth("device", "compact", 150),
		);
		// "MacBook Pro" stays whole.
		expect(getRecorderBarLabelWidth("device", "tight", 86)).toBe(86 + GAP);
	});

	it("never cuts status words short, and hides them only at minimal", () => {
		for (const density of ["full", "compact", "condensed", "tight", "narrow"] as const) {
			expect(getRecorderBarLabelWidth("status", density, 140)).toBe(140 + GAP);
		}
		expect(getRecorderBarLabelWidth("status", "minimal", 140)).toBe(0);
	});
});

describe("chooseRecorderBarDensity", () => {
	const chrome = 400;
	// source, choice, device, toggle, status, value.
	const fullWidth = chrome + 168 + 50 + 120 + 90 + 70 + 16 + 6 * GAP;
	const compactWidth = chrome + 128 + 50 + 96 + 90 + 70 + 16 + 6 * GAP;
	const condensedWidth = chrome + 112 + 50 + 96 + 90 + 70 + 16 + 6 * GAP;
	const tightWidth = chrome + 112 + 50 + 96 + 70 + 16 + 5 * GAP;
	const narrowWidth = chrome + 96 + 96 + 70 + 16 + 4 * GAP;
	const minimalWidth = chrome + 96 + 16 + 2 * GAP;

	it("keeps every label when the bar fits", () => {
		expect(
			chooseRecorderBarDensity({
				barWidth: fullWidth,
				availableWidth: fullWidth,
				current: "full",
				labels,
			}),
		).toBe("full");
	});

	it("steps down until the predicted width fits", () => {
		const choose = (availableWidth: number) =>
			chooseRecorderBarDensity({
				barWidth: fullWidth,
				availableWidth,
				current: "full",
				labels,
			});
		expect(choose(compactWidth)).toBe("compact");
		expect(choose(compactWidth - 1)).toBe("condensed");
		expect(choose(condensedWidth)).toBe("condensed");
		expect(choose(condensedWidth - 1)).toBe("tight");
		expect(choose(tightWidth)).toBe("tight");
		expect(choose(tightWidth - 1)).toBe("narrow");
		expect(choose(narrowWidth)).toBe("narrow");
		expect(choose(narrowWidth - 1)).toBe("minimal");
	});

	it("grows back once there is room again", () => {
		expect(
			chooseRecorderBarDensity({
				barWidth: minimalWidth,
				availableWidth: 2000,
				current: "minimal",
				labels,
			}),
		).toBe("full");
		expect(
			chooseRecorderBarDensity({
				barWidth: minimalWidth,
				availableWidth: compactWidth,
				current: "minimal",
				labels,
			}),
		).toBe("compact");
	});

	it("is stable: the chosen density predicts its own rendered width", () => {
		const availableWidth = fullWidth - 20;
		const chosen = chooseRecorderBarDensity({
			barWidth: fullWidth,
			availableWidth,
			current: "full",
			labels,
		});
		expect(chosen).toBe("compact");
		expect(
			chooseRecorderBarDensity({
				barWidth: compactWidth,
				availableWidth,
				current: chosen,
				labels,
			}),
		).toBe("compact");
	});

	it("falls back to the smallest density when nothing fits", () => {
		expect(
			chooseRecorderBarDensity({
				barWidth: fullWidth,
				availableWidth: 100,
				current: "full",
				labels,
			}),
		).toBe("minimal");
	});
});
