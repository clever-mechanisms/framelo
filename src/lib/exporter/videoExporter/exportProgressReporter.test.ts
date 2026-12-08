import { describe, expect, it, vi } from "vitest";
import type { ExportProgress } from "../types";
import { ExportMetricsRecorder } from "./exportMetricsRecorder";
import { ExportProgressReporter, IDLE_ENCODE_QUEUE_STATS } from "./exportProgressReporter";

function createReporter(onProgress: (progress: ExportProgress) => void) {
	let nowMs = 0;
	const reporter = new ExportProgressReporter(
		onProgress,
		new ExportMetricsRecorder(),
		() => IDLE_ENCODE_QUEUE_STATS,
		() => nowMs,
	);
	return {
		advance(ms: number) {
			nowMs += ms;
		},
		report: reporter.report.bind(reporter),
	};
}

describe("export progress reporting", () => {
	it("rate limits mid-render progress callbacks", () => {
		const onProgress = vi.fn();
		const { advance, report } = createReporter(onProgress);

		report(1, 300);
		for (let frame = 2; frame < 300; frame++) {
			advance(4);
			report(frame, 300);
		}
		advance(4);
		report(300, 300);

		const frames = onProgress.mock.calls.map(([progress]) => progress.currentFrame);
		// ~1.2 s of rendering at 4 ms/frame: first frame, one update per 100 ms, last frame.
		expect(frames[0]).toBe(1);
		expect(frames.at(-1)).toBe(300);
		expect(frames.length).toBeGreaterThanOrEqual(12);
		expect(frames.length).toBeLessThanOrEqual(15);
	});

	it("always reports finalizing progress", () => {
		const onProgress = vi.fn();
		const { report } = createReporter(onProgress);

		report(300, 300, "finalizing", 96);
		report(300, 300, "finalizing", 97);
		report(300, 300, "finalizing", 99);

		expect(onProgress.mock.calls.map(([progress]) => progress.percentage)).toEqual([
			96, 97, 99,
		]);
	});
});
