import { describe, expect, it } from "vitest";

import { shouldPublishAudioLevel } from "./useAudioLevelMeter";

describe("shouldPublishAudioLevel", () => {
	it("throttles level updates to roughly 15Hz", () => {
		expect(shouldPublishAudioLevel(0, 40, 16)).toBe(false);
		expect(shouldPublishAudioLevel(0, 40, 66)).toBe(true);
	});

	it("skips changes too small to see in the meter", () => {
		expect(shouldPublishAudioLevel(40, 40.5, 500)).toBe(false);
		expect(shouldPublishAudioLevel(40, 41, 500)).toBe(true);
		expect(shouldPublishAudioLevel(40, 0, 500)).toBe(true);
	});
});
