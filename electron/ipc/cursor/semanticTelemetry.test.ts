import { describe, expect, it } from "vitest";
import {
	normalizeSemanticTarget,
	optionalCaptureEvents,
	parseActivityLine,
} from "./semanticTelemetry";

const frame = { x: -200, y: 50, width: 400, height: 200 };
const bounds = { x: -300, y: 70, width: 200, height: 40 };

describe("semantic geometry", () => {
	it("clips screen rectangles and preserves zero-width carets", () => {
		const target = normalizeSemanticTarget(
			{
				role: "AXTextArea",
				subrole: "AXSearchField",
				bounds,
				pid: 7,
				isNoise: false,
				caretBounds: { x: 0, y: 70, width: 0, height: 40 },
				extra: "discard",
			},
			frame,
		);
		expect(target).toEqual({
			role: "AXTextArea",
			subrole: "AXSearchField",
			pid: 7,
			isNoise: false,
			bounds: { x: 0, y: 0.1, width: 0.25, height: expect.closeTo(0.2) },
			caretBounds: { x: 0.5, y: 0.1, width: 0, height: expect.closeTo(0.2) },
		});
	});

	it("rechecks container size in the capture frame and omits malformed fields", () => {
		const raw = {
			role: "AXButton",
			containerRole: "AXGroup",
			containerBounds: frame,
			pid: -1,
			bounds: {},
			caretBounds: { x: -201, y: 50, width: 0, height: 6 },
		};
		expect(normalizeSemanticTarget(raw, frame)).toEqual({ role: "AXButton" });
		expect(
			normalizeSemanticTarget({ ...raw, containerBounds: { ...frame, width: 40 } }, frame)
				?.containerRole,
		).toBe("AXGroup");
		expect(
			normalizeSemanticTarget({ ...raw, containerRole: "AXSheet" }, frame)?.containerRole,
		).toBe("AXSheet");
		expect(normalizeSemanticTarget({ role: "" })).toBeUndefined();
	});
});

it("validates activity records and excludes paused or malformed input", () => {
	expect(parseActivityLine("SCROLL:-3:4:50:100", (time) => time - 40)).toEqual({
		kind: "scroll",
		event: { deltaX: -3, deltaY: 4, velocity: 50, timeMs: 60 },
	});
	for (const line of [
		"SCROLL:1::0:12",
		"SCROLL:0:0:0:0",
		"SEMANTIC:{",
		'APP_SWITCH:{"monotonicMs":"NaN"}',
	]) {
		expect(parseActivityLine(line, Number)).toBeUndefined();
	}
	expect(
		parseActivityLine('APP_SWITCH:{"appName":"Docs","monotonicMs":42}', () => null),
	).toBeUndefined();
	expect(optionalCaptureEvents({ scrollEvents: [{}], appSwitches: [null] })).toEqual({});
});
