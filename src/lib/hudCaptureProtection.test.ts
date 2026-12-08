import { describe, expect, it } from "vitest";

import { getHudCaptureExcludedProcessIds } from "./hudCaptureProtection";

describe("getHudCaptureExcludedProcessIds", () => {
	it("passes the current process to capture when protection is enabled", () => {
		expect(getHudCaptureExcludedProcessIds(true, 4512)).toEqual([4512]);
	});

	it.each([
		[false, 4512],
		[true, 0],
		[true, Number.NaN],
	])("returns no native exclusions for enabled=%s, pid=%s", (enabled, pid) => {
		expect(getHudCaptureExcludedProcessIds(enabled, pid)).toEqual([]);
	});
});
