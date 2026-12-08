import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));

const { nativeVideoExportSessions } = await import("./native-video");
const exportStream = await import("./exportStream");
const { isExportInProgress } = await import("./exportActivity");

describe("isExportInProgress", () => {
	afterEach(() => {
		nativeVideoExportSessions.clear();
		vi.restoreAllMocks();
	});

	it("is false with no native session and no open stream", () => {
		expect(isExportInProgress()).toBe(false);
	});

	it("is true while a native export session is open", () => {
		nativeVideoExportSessions.set("s1", {} as never);
		expect(isExportInProgress()).toBe(true);
	});

	it("is true while an export stream is open", () => {
		vi.spyOn(exportStream, "hasOpenExportStreams").mockReturnValue(true);
		expect(isExportInProgress()).toBe(true);
	});
});
