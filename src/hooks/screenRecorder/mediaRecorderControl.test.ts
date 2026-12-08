import { describe, expect, it, vi } from "vitest";
import { stopActiveMediaRecorder, waitForMediaRecorderStop } from "./mediaRecorderControl";

type RecordingState = "inactive" | "recording" | "paused";

function createMockMediaRecorder(state: RecordingState) {
	return { state, stop: vi.fn() };
}

describe("stopActiveMediaRecorder", () => {
	it("stops recorder when in recording state", () => {
		const recorder = createMockMediaRecorder("recording");
		expect(stopActiveMediaRecorder(recorder)).toBe(true);
		expect(recorder.stop).toHaveBeenCalled();
	});

	it("stops recorder when in paused state", () => {
		const recorder = createMockMediaRecorder("paused");
		expect(stopActiveMediaRecorder(recorder)).toBe(true);
		expect(recorder.stop).toHaveBeenCalled();
	});

	it("does not stop recorder when already inactive", () => {
		const recorder = createMockMediaRecorder("inactive");
		expect(stopActiveMediaRecorder(recorder)).toBe(false);
		expect(recorder.stop).not.toHaveBeenCalled();
	});

	it("handles null or undefined recorder gracefully", () => {
		expect(stopActiveMediaRecorder(null)).toBe(false);
		expect(stopActiveMediaRecorder(undefined)).toBe(false);
	});

	it("swallows errors if recorder.stop() throws during cleanup", () => {
		const recorder = createMockMediaRecorder("recording");
		recorder.stop.mockImplementation(() => {
			throw new Error("InvalidStateError");
		});
		expect(stopActiveMediaRecorder(recorder)).toBe(false);
	});
});

describe("waitForMediaRecorderStop", () => {
	it("resolves right away without an active recorder", async () => {
		await expect(waitForMediaRecorderStop(null)).resolves.toBeUndefined();
		await expect(waitForMediaRecorderStop({ state: "inactive" })).resolves.toBeUndefined();
		// Recorders without event listeners (test doubles) never block a restart.
		await expect(waitForMediaRecorderStop({ state: "recording" })).resolves.toBeUndefined();
	});

	it("waits for the stop event of an active recorder", async () => {
		const target = new EventTarget();
		const recorder = {
			state: "recording" as RecordingState,
			addEventListener: target.addEventListener.bind(target),
		};
		let done = false;
		const stopped = waitForMediaRecorderStop(recorder).then(() => {
			done = true;
		});
		await Promise.resolve();
		expect(done).toBe(false);
		target.dispatchEvent(new Event("stop"));
		await stopped;
		expect(done).toBe(true);
	});

	it("gives up after the timeout when stop never fires", async () => {
		vi.useFakeTimers();
		try {
			const target = new EventTarget();
			const stopped = waitForMediaRecorderStop(
				{ state: "paused", addEventListener: target.addEventListener.bind(target) },
				500,
			);
			vi.advanceTimersByTime(500);
			await expect(stopped).resolves.toBeUndefined();
		} finally {
			vi.useRealTimers();
		}
	});
});
