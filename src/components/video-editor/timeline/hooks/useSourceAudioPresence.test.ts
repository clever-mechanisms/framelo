import { describe, expect, it } from "vitest";
import { resolveSourceAudioPresenceFromProbe } from "./useSourceAudioPresence";

describe("source audio presence probe", () => {
	it("reads the audio stream flag from a successful probe", () => {
		expect(
			resolveSourceAudioPresenceFromProbe({ success: true, metadata: { hasAudio: true } }),
		).toBe("present");
		expect(
			resolveSourceAudioPresenceFromProbe({ success: true, metadata: { hasAudio: false } }),
		).toBe("absent");
	});

	it("reports unknown when the probe fails, so the peaks decide", () => {
		expect(resolveSourceAudioPresenceFromProbe({ success: false })).toBe("unknown");
		expect(resolveSourceAudioPresenceFromProbe({ success: true })).toBe("unknown");
		expect(resolveSourceAudioPresenceFromProbe(null)).toBe("unknown");
	});
});
