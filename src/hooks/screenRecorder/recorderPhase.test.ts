import { describe, expect, it } from "vitest";
import {
	IDLE_RECORDER_STATUS,
	nextRecorderStatus,
	type RecorderEvent,
	type RecorderStatus,
	recorderFlags,
} from "./recorderPhase";

function run(events: RecorderEvent[], from: RecorderStatus = IDLE_RECORDER_STATUS) {
	return events.reduce(nextRecorderStatus, from);
}

describe("recorder phase", () => {
	it("walks a take with a countdown from idle to idle", () => {
		const steps: Array<[RecorderEvent, ReturnType<typeof recorderFlags>]> = [
			[
				"startBegan",
				{ recording: false, starting: true, countdownActive: false, finalizing: false },
			],
			[
				"countdownShown",
				{ recording: false, starting: true, countdownActive: true, finalizing: false },
			],
			[
				"countdownEnded",
				{ recording: false, starting: true, countdownActive: false, finalizing: false },
			],
			// The start settles just after its take began: the bar stays starting until then.
			[
				"recordingStarted",
				{ recording: true, starting: true, countdownActive: false, finalizing: false },
			],
			[
				"startSettled",
				{ recording: true, starting: false, countdownActive: false, finalizing: false },
			],
			[
				"recordingEnded",
				{ recording: false, starting: false, countdownActive: false, finalizing: false },
			],
			[
				"finalizingStarted",
				{ recording: false, starting: false, countdownActive: false, finalizing: true },
			],
			[
				"finalizingEnded",
				{ recording: false, starting: false, countdownActive: false, finalizing: false },
			],
		];
		let status = IDLE_RECORDER_STATUS;
		for (const [event, flags] of steps) {
			status = nextRecorderStatus(status, event);
			expect(recorderFlags(status), event).toEqual(flags);
		}
		expect(status).toEqual(IDLE_RECORDER_STATUS);
	});

	it("allows one start at a time", () => {
		const starting = run(["startBegan", "countdownShown"]);
		expect(nextRecorderStatus(starting, "startBegan")).toBe(starting);
	});

	it("returns to idle when a start settles before recording (cancelled or failed)", () => {
		expect(run(["startBegan", "startSettled"])).toEqual(IDLE_RECORDER_STATUS);
		expect(run(["startBegan", "countdownShown", "startSettled"])).toEqual(IDLE_RECORDER_STATUS);
	});

	it("ignores events that do not apply to the phase", () => {
		for (const event of ["countdownShown", "countdownEnded", "finalizingEnded"] as const) {
			expect(nextRecorderStatus(IDLE_RECORDER_STATUS, event)).toBe(IDLE_RECORDER_STATUS);
		}
		const recording = run(["recordingStarted"]);
		for (const event of ["countdownShown", "countdownEnded", "startSettled"] as const) {
			expect(nextRecorderStatus(recording, event)).toBe(recording);
		}
		// A stopping take keeps finalizing until it is finished, whatever else reports in.
		const stopping = run(["recordingStarted", "finalizingStarted"]);
		for (const event of ["recordingStarted", "recordingEnded", "countdownShown"] as const) {
			expect(nextRecorderStatus(stopping, event)).toBe(stopping);
		}
	});

	it("keeps the start in flight when an interruption finalizes during its countdown", () => {
		const interrupted = run(["startBegan", "countdownShown", "finalizingStarted"]);
		expect(recorderFlags(interrupted)).toEqual({
			recording: false,
			starting: true,
			countdownActive: false,
			finalizing: true,
		});
		expect(run(["countdownEnded", "finalizingEnded", "startSettled"], interrupted)).toEqual(
			IDLE_RECORDER_STATUS,
		);
	});
});
