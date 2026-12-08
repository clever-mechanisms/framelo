import { afterEach, describe, expect, it, vi } from "vitest";
import { copyTextToClipboard } from "./clipboard";

describe("copyTextToClipboard", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("prefers electronAPI.writeClipboardText when available", async () => {
		const writeClipboardText = vi.fn().mockResolvedValue({ success: true });
		vi.stubGlobal("window", {
			electronAPI: { writeClipboardText },
		});

		const result = await copyTextToClipboard("error message");
		expect(result).toBe(true);
		expect(writeClipboardText).toHaveBeenCalledWith("error message");
	});

	it("falls back to navigator.clipboard.writeText if electronAPI fails", async () => {
		const writeClipboardText = vi.fn().mockRejectedValue(new Error("IPC failed"));
		const navWriteText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal("window", {
			electronAPI: { writeClipboardText },
		});
		vi.stubGlobal("navigator", {
			clipboard: { writeText: navWriteText },
		});

		const result = await copyTextToClipboard("fallback text");
		expect(result).toBe(true);
		expect(navWriteText).toHaveBeenCalledWith("fallback text");
	});

	it("returns false if all copy mechanisms fail", async () => {
		vi.stubGlobal("window", {
			electronAPI: { writeClipboardText: vi.fn().mockResolvedValue({ success: false }) },
		});
		vi.stubGlobal("navigator", {
			clipboard: { writeText: vi.fn().mockRejectedValue(new Error("Denied")) },
		});

		const result = await copyTextToClipboard("failed copy");
		expect(result).toBe(false);
	});
});
