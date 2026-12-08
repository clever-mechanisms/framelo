import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	status: vi.fn(),
	ask: vi.fn(),
	sources: vi.fn(),
	open: vi.fn(),
	writeClipboardText: vi.fn(),
}));
vi.mock("electron", () => ({
	ipcMain: {
		handle: (key: string, handler: (...args: unknown[]) => unknown) =>
			mocks.handlers.set(key, handler),
	},
	desktopCapturer: { getSources: mocks.sources },
	clipboard: { writeText: mocks.writeClipboardText },
	systemPreferences: { getMediaAccessStatus: mocks.status, askForMediaAccess: mocks.ask },
	shell: { openExternal: mocks.open },
}));
vi.mock("../../ipcCore/utils", () => ({
	getMacPrivacySettingsUrl: (pane: string) => `settings:${pane}`,
}));

import { registerPermissionHandlers } from "./permissions";

beforeEach(() => {
	vi.resetAllMocks();
	mocks.handlers.clear();
	registerPermissionHandlers();
});
it("does not prompt or open settings merely by registering permission handlers", () => {
	expect(mocks.sources).not.toHaveBeenCalled();
	expect(mocks.open).not.toHaveBeenCalled();
	expect(mocks.writeClipboardText).not.toHaveBeenCalled();
});
it("copies complete Unicode error details through the native clipboard handler", () => {
	const text = "Export failed\n\nEncoding — café 🎥";
	expect(mocks.handlers.get("write-clipboard-text")!({}, text)).toEqual({ success: true });
	expect(mocks.writeClipboardText).toHaveBeenCalledWith(text);
});
it("reports a failed native clipboard write so the renderer can fall back", () => {
	const log = vi.spyOn(console, "error").mockImplementation(() => {});
	try {
		mocks.writeClipboardText.mockImplementationOnce(() => {
			throw new Error("Native write failed");
		});
		expect(mocks.handlers.get("write-clipboard-text")!({}, "Owned error")).toEqual({
			success: false,
			error: "Error: Native write failed",
		});
	} finally {
		log.mockRestore();
	}
});
it("registers first-time Screen Recording access before opening its settings", async () => {
	mocks.status.mockReturnValue("not-determined");
	mocks.sources.mockResolvedValue([]);
	expect(await mocks.handlers.get("open-screen-recording-preferences")!()).toEqual({
		success: true,
	});
	expect(mocks.sources).toHaveBeenCalledWith({
		types: ["screen"],
		thumbnailSize: { width: 0, height: 0 },
	});
	expect(mocks.sources.mock.invocationCallOrder[0]).toBeLessThan(
		mocks.open.mock.invocationCallOrder[0],
	);
	expect(mocks.open).toHaveBeenCalledWith("settings:screen");
});
it("opens settings even when the first-time capture request is rejected", async () => {
	mocks.status.mockReturnValue("not-determined");
	mocks.sources.mockRejectedValue(new Error("Denied"));
	expect(await mocks.handlers.get("open-screen-recording-preferences")!()).toEqual({
		success: true,
	});
	expect(mocks.open).toHaveBeenCalledWith("settings:screen");
});
it("does not enumerate screens for an already determined permission", async () => {
	mocks.status.mockReturnValue("denied");
	await mocks.handlers.get("open-screen-recording-preferences")!();
	expect(mocks.sources).not.toHaveBeenCalled();
	expect(mocks.open).toHaveBeenCalledWith("settings:screen");
});
it("reports microphone and camera access without prompting", () => {
	mocks.status.mockReturnValue("denied");
	expect(mocks.handlers.get("get-media-access-status")!({}, "camera")).toEqual({
		success: true,
		status: "denied",
	});
	expect(mocks.status).toHaveBeenCalledWith("camera");
	expect(mocks.ask).not.toHaveBeenCalled();
	expect(mocks.handlers.get("get-media-access-status")!({}, "screen")).toMatchObject({
		success: false,
	});
});
it("asks for first-time microphone access instead of opening System Settings", async () => {
	mocks.status.mockReturnValue("not-determined");
	mocks.ask.mockResolvedValue(true);
	expect(await mocks.handlers.get("request-media-access")!({}, "microphone")).toEqual({
		success: true,
		granted: true,
	});
	expect(mocks.ask).toHaveBeenCalledWith("microphone");
	expect(mocks.open).not.toHaveBeenCalled();
});
it("opens the camera privacy settings once macOS has stopped asking", async () => {
	mocks.status.mockReturnValue("denied");
	expect(await mocks.handlers.get("request-media-access")!({}, "camera")).toEqual({
		success: true,
		granted: false,
	});
	expect(mocks.ask).not.toHaveBeenCalled();
	expect(mocks.open).toHaveBeenCalledWith("settings:camera");
});
