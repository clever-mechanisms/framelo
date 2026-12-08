import { describe, expect, it, vi } from "vitest";
import { copyExportedFileToClipboard } from "./exportClipboard";

describe("export clipboard", () => {
	it("returns the main-process result", async () => {
		const api = { copyFileToClipboard: vi.fn().mockResolvedValue({ success: true }) };
		await expect(copyExportedFileToClipboard("/tmp/clip.mp4", api)).resolves.toEqual({
			success: true,
		});
		expect(api.copyFileToClipboard).toHaveBeenCalledWith("/tmp/clip.mp4");
	});

	it("turns an IPC rejection into a failed result", async () => {
		const api = { copyFileToClipboard: vi.fn().mockRejectedValue(new Error("no handler")) };
		await expect(copyExportedFileToClipboard("/tmp/clip.mp4", api)).resolves.toEqual({
			success: false,
			error: "Error: no handler",
		});
	});
});
