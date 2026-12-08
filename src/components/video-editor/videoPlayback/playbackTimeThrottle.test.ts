import { describe, expect, it, vi } from "vitest";
import { createPlaybackTimeThrottle, createPlayheadChannel } from "./playbackTimeThrottle";

function setup() {
	let clock = 0;
	const commitTime = vi.fn();
	const commitPlaying = vi.fn();
	const onFrame = vi.fn();
	const throttle = createPlaybackTimeThrottle({
		commitTime,
		commitPlaying,
		onFrame,
		intervalMs: 50,
		now: () => clock,
	});
	return {
		throttle,
		commitTime,
		commitPlaying,
		onFrame,
		advance: (ms: number) => {
			clock += ms;
		},
	};
}

describe("createPlaybackTimeThrottle", () => {
	it("commits every paused update immediately", () => {
		const { throttle, commitTime } = setup();
		throttle.onTimeUpdate(1);
		throttle.onTimeUpdate(1.01);
		expect(commitTime.mock.calls).toEqual([[1], [1.01]]);
	});

	it("throttles playback updates but reports every frame", () => {
		const { throttle, commitTime, onFrame, advance } = setup();
		throttle.onPlayStateChange(true);
		throttle.onTimeUpdate(0);
		for (let frame = 1; frame <= 6; frame++) {
			advance(16);
			throttle.onTimeUpdate(frame * 0.016);
		}
		// 0ms commit, then the first frame at least 50ms later (64ms).
		expect(commitTime.mock.calls).toEqual([[0], [0.064]]);
		expect(onFrame).toHaveBeenCalledTimes(7);
		expect(onFrame).toHaveBeenLastCalledWith(0.096, true);
	});

	it("commits the exact position before reporting a pause", () => {
		const { throttle, commitTime, commitPlaying, advance } = setup();
		const order: string[] = [];
		commitTime.mockImplementation((time: number) => order.push(`time:${time}`));
		commitPlaying.mockImplementation((playing: boolean) => order.push(`playing:${playing}`));
		throttle.onPlayStateChange(true);
		throttle.onTimeUpdate(2);
		advance(16);
		throttle.onTimeUpdate(2.016);
		throttle.onPlayStateChange(false);
		expect(order).toEqual(["playing:true", "time:2", "time:2.016", "playing:false"]);
	});

	it("commits seeks during playback immediately", () => {
		const { throttle, commitTime, advance } = setup();
		throttle.onPlayStateChange(true);
		throttle.onTimeUpdate(1);
		advance(16);
		throttle.onTimeUpdate(5);
		expect(commitTime.mock.calls).toEqual([[1], [5]]);
	});
});

describe("createPlayheadChannel", () => {
	it("notifies subscribers until they unsubscribe", () => {
		const channel = createPlayheadChannel();
		const listener = vi.fn();
		const unsubscribe = channel.subscribe(listener);
		channel.publish(1.5, true);
		expect(listener).toHaveBeenCalledWith(1.5);
		expect(channel.isPlaying).toBe(true);
		expect(channel.time).toBe(1.5);
		unsubscribe();
		channel.publish(2, false);
		expect(listener).toHaveBeenCalledTimes(1);
	});
});
