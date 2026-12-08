import { describe, expect, it, vi } from "vitest";
import { acquireBrowserScreenCapture } from "./browserScreenCapture";

describe("browser screen capture fallback", () => {
	for (const name of ["NotSupportedError", "NotAllowedError"]) {
		it(`retries without audio when audio capture fails (${name})`, async () => {
			const stream = {} as MediaStream;
			const request = vi
				.fn()
				.mockRejectedValueOnce(new DOMException("Audio unavailable", name))
				.mockResolvedValueOnce(stream);
			const onAudioFallback = vi.fn();
			expect(
				await acquireBrowserScreenCapture({ request, audio: true, onAudioFallback }),
			).toBe(stream);
			expect(request.mock.calls).toEqual([[true], [false]]);
			expect(onAudioFallback).toHaveBeenCalledOnce();
		});
	}
	it("does not retry video-only capture failures", async () => {
		const error = new Error("Closed window");
		const request = vi.fn().mockRejectedValue(error);
		const onAudioFallback = vi.fn();
		await expect(
			acquireBrowserScreenCapture({ request, audio: false, onAudioFallback }),
		).rejects.toBe(error);
		expect(request).toHaveBeenCalledOnce();
		expect(onAudioFallback).not.toHaveBeenCalled();
	});
});
