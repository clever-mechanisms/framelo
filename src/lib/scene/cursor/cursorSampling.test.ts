import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import { findLatestInteractionSample } from "./cursorSampling";

describe("findLatestInteractionSample", () => {
	const interactionArb = fc.constantFrom(
		undefined,
		"move",
		"click",
		"double-click",
		"right-click",
		"middle-click",
		"mouseup",
	);
	const samplesArb = fc
		.array(fc.tuple(fc.nat({ max: 5000 }), interactionArb), { maxLength: 60 })
		.map((pairs) =>
			pairs
				.sort((a, b) => a[0] - b[0])
				.map(
					([timeMs, interactionType], index) =>
						({
							timeMs,
							x: index,
							y: index,
							interactionType,
						}) as unknown as CursorTelemetryPoint,
				),
		);

	it("matches the linear scan on time-ordered telemetry", () => {
		fc.assert(
			fc.property(samplesArb, fc.integer({ min: -10, max: 5100 }), (samples, timeMs) => {
				let expected: CursorTelemetryPoint | null = null;
				for (let index = samples.length - 1; index >= 0; index -= 1) {
					const sample = samples[index];
					if (sample.timeMs > timeMs) continue;
					if (
						sample.interactionType === "click" ||
						sample.interactionType === "double-click" ||
						sample.interactionType === "right-click" ||
						sample.interactionType === "middle-click"
					) {
						expected = sample;
						break;
					}
				}
				expect(findLatestInteractionSample(samples, timeMs)).toBe(expected);
			}),
		);
	});
});
