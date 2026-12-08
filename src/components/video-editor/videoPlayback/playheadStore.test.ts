import { describe, expect, it, vi } from "vitest";
import { createPlayheadStore } from "./playheadStore";

describe("createPlayheadStore", () => {
	it("notifies subscribers once per committed change", () => {
		const store = createPlayheadStore();
		const listener = vi.fn();
		const unsubscribe = store.subscribe(listener);

		store.setTime(1.5);
		store.setTime(1.5);
		store.setTime((previous) => previous + 0.5);

		expect(store.getTime()).toBe(2);
		expect(listener).toHaveBeenCalledTimes(2);

		unsubscribe();
		store.setTime(3);
		expect(listener).toHaveBeenCalledTimes(2);
		expect(store.getTime()).toBe(3);
	});

	it("starts at the given time", () => {
		expect(createPlayheadStore(4).getTime()).toBe(4);
	});
});
