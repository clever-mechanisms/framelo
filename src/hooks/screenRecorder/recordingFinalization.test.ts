import { describe, expect, it, vi } from "vitest";
import { recoveredWebcam } from "./recordingFinalization";

describe("recoveredWebcam", () => {
	it("uses the webcam file the capture helper recorded", async () => {
		const stopBrowserWebcam = vi.fn().mockResolvedValue(null);
		await expect(
			recoveredWebcam(
				{ webcamPath: "/rec/recording-1-webcam.mp4", webcamTimeOffsetMs: 29 },
				stopBrowserWebcam,
			),
		).resolves.toEqual({ path: "/rec/recording-1-webcam.mp4", timeOffsetMs: 29 });
		expect(stopBrowserWebcam).not.toHaveBeenCalled();
	});

	it("falls back to the browser webcam recorder", async () => {
		await expect(
			recoveredWebcam({}, vi.fn().mockResolvedValue("/rec/recording-1-webcam.webm")),
		).resolves.toEqual({ path: "/rec/recording-1-webcam.webm", timeOffsetMs: null });
	});
});
