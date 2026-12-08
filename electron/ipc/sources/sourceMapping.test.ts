import { describe, expect, it, vi } from "vitest";

import { getScreenSourceIdForDisplay, resolveDisplayMediaSource } from "./sourceMapping";

describe("getScreenSourceIdForDisplay", () => {
	it("keeps the live Electron screen source when one is available", () => {
		expect(
			getScreenSourceIdForDisplay({
				displayId: "42",
				matchedSourceId: "screen:42:0",
			}),
		).toBe("screen:42:0");
	});

	it("keeps unmatched screens on the explicit fallback id", () => {
		expect(
			getScreenSourceIdForDisplay({
				displayId: "42",
				matchedSourceId: undefined,
			}),
		).toBe("screen:fallback:42");
	});
});

describe("display media source resolution", () => {
	it("returns only the requested source and excludes preview pixels", async () => {
		const getSources = vi.fn().mockResolvedValue([
			{ id: "screen:1:0", name: "Screen" },
			{ id: "window:101:0", name: "Document", thumbnail: "pixels" },
		]);
		expect(
			await resolveDisplayMediaSource({
				selectedSourceId: "window:101:0",
				getSources,
			}),
		).toEqual({ id: "window:101:0", name: "Document" });
	});
	it("does not record a different source if the selected window closes", async () => {
		const getSources = vi.fn().mockResolvedValue([{ id: "screen:1:0", name: "Screen" }]);
		expect(
			await resolveDisplayMediaSource({
				selectedSourceId: "window:101:0",
				getSources,
			}),
		).toBeNull();
	});
	it("does not pick a default without a selected source", async () => {
		const getSources = vi.fn();
		expect(await resolveDisplayMediaSource({ selectedSourceId: null, getSources })).toBeNull();
		expect(getSources).not.toHaveBeenCalled();
	});
});
