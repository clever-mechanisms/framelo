import { describe, expect, it, vi } from "vitest";

import { resolveWindowUnavailableInterruption } from "./recordingInterruption";

describe("resolveWindowUnavailableInterruption", () => {
	it("recovers the recording when the user keeps it", async () => {
		const recoverRecording = vi.fn().mockResolvedValue("/Framelo/recording-1.mp4");

		await expect(
			resolveWindowUnavailableInterruption({
				confirmKeepRecording: vi.fn().mockResolvedValue(true),
				recoverRecording,
			}),
		).resolves.toBe("recovered");
		expect(recoverRecording).toHaveBeenCalledTimes(1);
	});

	it("deletes the footage instead of recovering when the user discards", async () => {
		const recoverRecording = vi.fn();
		const discardRecording = vi.fn().mockResolvedValue(true);

		await expect(
			resolveWindowUnavailableInterruption({
				confirmKeepRecording: vi.fn().mockResolvedValue(false),
				recoverRecording,
				discardRecording,
			}),
		).resolves.toBe("discarded");
		expect(recoverRecording).not.toHaveBeenCalled();
		expect(discardRecording).toHaveBeenCalledTimes(1);
	});

	it("reports a failed discard when the footage could not be deleted", async () => {
		await expect(
			resolveWindowUnavailableInterruption({
				confirmKeepRecording: vi.fn().mockResolvedValue(false),
				recoverRecording: vi.fn(),
				discardRecording: vi.fn().mockResolvedValue(false),
			}),
		).resolves.toBe("discard-failed");
	});

	it("does not claim a discard succeeded when deletion is unavailable", async () => {
		await expect(
			resolveWindowUnavailableInterruption({
				confirmKeepRecording: vi.fn().mockResolvedValue(false),
				recoverRecording: vi.fn(),
			}),
		).resolves.toBe("discard-failed");
	});

	it("reports a failed discard when deleting the footage throws", async () => {
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

		await expect(
			resolveWindowUnavailableInterruption({
				confirmKeepRecording: vi.fn().mockResolvedValue(false),
				recoverRecording: vi.fn(),
				discardRecording: vi.fn().mockRejectedValue(new Error("EPERM")),
			}),
		).resolves.toBe("discard-failed");

		consoleError.mockRestore();
	});

	it("does not delete the footage when the user keeps it", async () => {
		const discardRecording = vi.fn();

		await resolveWindowUnavailableInterruption({
			confirmKeepRecording: vi.fn().mockResolvedValue(true),
			recoverRecording: vi.fn().mockResolvedValue(null),
			discardRecording,
		});
		expect(discardRecording).not.toHaveBeenCalled();
	});

	it("reports a failed recovery when nothing could be recovered", async () => {
		await expect(
			resolveWindowUnavailableInterruption({
				confirmKeepRecording: vi.fn().mockResolvedValue(true),
				recoverRecording: vi.fn().mockResolvedValue(null),
			}),
		).resolves.toBe("recovery-failed");
	});

	it("reports a failed recovery when recovery throws", async () => {
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);

		await expect(
			resolveWindowUnavailableInterruption({
				confirmKeepRecording: vi.fn().mockResolvedValue(true),
				recoverRecording: vi.fn().mockRejectedValue(new Error("mux failed")),
			}),
		).resolves.toBe("recovery-failed");

		consoleError.mockRestore();
	});

	it("keeps the recording when the confirm dialog is unavailable", async () => {
		const recoverRecording = vi.fn().mockResolvedValue("/Framelo/recording-1.mp4");

		await expect(resolveWindowUnavailableInterruption({ recoverRecording })).resolves.toBe(
			"recovered",
		);
		expect(recoverRecording).toHaveBeenCalledTimes(1);
	});

	it("keeps the recording when the confirm dialog fails", async () => {
		const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const recoverRecording = vi.fn().mockResolvedValue("/Framelo/recording-1.mp4");

		await expect(
			resolveWindowUnavailableInterruption({
				confirmKeepRecording: vi.fn().mockRejectedValue(new Error("no dialog")),
				recoverRecording,
			}),
		).resolves.toBe("recovered");
		expect(recoverRecording).toHaveBeenCalledTimes(1);

		consoleError.mockRestore();
	});
});
