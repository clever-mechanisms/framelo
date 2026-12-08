import { describe, expect, it, vi } from "vitest";
import { buildMacFileUrlBuffer, copyFileToClipboard } from "./fileClipboard";

describe("file clipboard", () => {
	it("encodes macOS file URLs so spaces, # and non-ASCII names survive", () => {
		expect(buildMacFileUrlBuffer("/Users/me/Movies/Mi vídeo #1.mp4").toString("utf8")).toBe(
			"file:///Users/me/Movies/Mi%20v%C3%ADdeo%20%231.mp4",
		);
	});

	it("writes a single public.file-url entry", () => {
		const writeBuffer = vi.fn();
		const result = copyFileToClipboard("/tmp/a b.mp4", { writeBuffer });
		expect(result).toEqual({ success: true });
		expect(writeBuffer).toHaveBeenCalledTimes(1);
		expect(writeBuffer.mock.calls[0][0]).toBe("public.file-url");
		expect(writeBuffer.mock.calls[0][1].toString("utf8")).toBe("file:///tmp/a%20b.mp4");
	});
});
