import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	update: vi.fn(),
}));
vi.mock("electron", () => ({
	app: { getPath: () => "", getVersion: () => "0.0.0" },
	BrowserWindow: { fromWebContents: () => null },
	ipcMain: {
		handle: (key: string, handler: (...args: unknown[]) => unknown) =>
			mocks.handlers.set(key, handler),
		on: vi.fn(),
	},
}));
vi.mock("../settings/recordingPreferencesStore", async (importOriginal) => ({
	...(await importOriginal<typeof import("../settings/recordingPreferencesStore")>()),
	createRecordingPreferencesStore: () => ({ read: async () => ({}), update: mocks.update }),
}));
vi.mock("../countdown", () => ({ getCountdownController: vi.fn() }));
vi.mock("../../ipcCore/utils", () => ({
	getScreen: vi.fn(),
	parseJsonWithByteOrderMark: JSON.parse,
}));

import { registerSettingsHandlers } from "./settings";

beforeEach(() => {
	mocks.update.mockReset();
	mocks.handlers.clear();
	registerSettingsHandlers();
});

it("ignores a renderer-supplied recordings folder and unknown keys", async () => {
	const result = await mocks.handlers.get("set-recording-preferences")!(
		{},
		{
			microphoneEnabled: true,
			webcamDeviceId: "camera",
			recordingsDir: "/tmp/elsewhere",
			somethingElse: "x",
		},
	);
	expect(result).toEqual({ success: true });
	expect(mocks.update).toHaveBeenCalledWith({
		microphoneEnabled: true,
		webcamDeviceId: "camera",
	});
});

it("drops mistyped values but keeps an explicit undefined that clears a device", async () => {
	await mocks.handlers.get("set-recording-preferences")!(
		{},
		{ systemAudioEnabled: "yes", microphoneDeviceId: undefined },
	);
	expect(mocks.update).toHaveBeenCalledWith({ microphoneDeviceId: undefined });
});

it("writes nothing for a non-object payload", async () => {
	await mocks.handlers.get("set-recording-preferences")!({}, "/tmp/elsewhere");
	expect(mocks.update).toHaveBeenCalledWith({});
});
