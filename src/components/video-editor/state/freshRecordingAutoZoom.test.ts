import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FreshRecordingAutoZoom } from "./freshRecordingAutoZoom";

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("window", globalThis);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});
it("debounces telemetry changes, deduplicates a stable count, and honors manual pinning", () => {
	const state = new FreshRecordingAutoZoom(),
		suggest = vi.fn();
	state.awaitRecording("rec");
	state.schedule("rec", 1, suggest);
	vi.advanceTimersByTime(450);
	state.schedule("rec", 2, suggest);
	vi.advanceTimersByTime(450);
	state.schedule("rec", 2, suggest);
	expect(suggest).not.toHaveBeenCalled();
	vi.advanceTimersByTime(50);
	expect(suggest).toHaveBeenCalledTimes(1);
	state.schedule("rec", 3, suggest);
	state.markSuggested("rec");
	vi.runAllTimers();
	expect(state.isAwaiting("rec")).toBe(false);
	expect(suggest).toHaveBeenCalledTimes(1);
});
it("can reschedule the same count after cancellation, reset, or switching sources", () => {
	const state = new FreshRecordingAutoZoom(),
		suggest = vi.fn();
	state.awaitRecording("a");
	state.schedule("a", 1, suggest);
	state.cancel();
	state.schedule("a", 1, suggest);
	vi.runAllTimers();
	expect(suggest).toHaveBeenCalledTimes(1);
	state.awaitRecording("b");
	state.schedule("b", 1, suggest);
	state.awaitRecording("c");
	state.schedule("b", 1, suggest);
	vi.runAllTimers();
	expect(suggest).toHaveBeenCalledTimes(1);
	state.resetSource();
	state.schedule("c", 1, suggest);
	vi.runAllTimers();
	expect(suggest).toHaveBeenCalledTimes(2);
});
