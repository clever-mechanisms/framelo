import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	LAST_CAPTURE_AREA_SETTING,
	REMEMBER_LAST_AREA_SETTING,
} from "../../../shared/domain/appShell";

const f = vi.hoisted(() => ({
	store: new Map<string, unknown>(),
	send: vi.fn(),
	select: vi.fn(),
	recording: false,
	displays: [{ id: 2, bounds: { x: -800, y: 0, width: 800, height: 600 } }],
}));
vi.mock("electron", () => ({
	BrowserWindow: {
		getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: f.send } }],
	},
}));
vi.mock("../../appSettingsStore", () => ({
	readAppSetting: (k: string) => f.store.get(k),
	writeAppSetting: (k: string, v: unknown) => f.store.set(k, v),
}));
vi.mock("../../ipcCore/utils", () => ({ getScreen: () => ({ getAllDisplays: () => f.displays }) }));
vi.mock("../../ipcCore/state", () => ({ setSelectedSource: f.select }));
vi.mock("../cursor/captureSession", () => ({
	cursorCaptureSession: {
		get active() {
			return f.recording;
		},
	},
}));

import {
	getValidatedLastCaptureArea,
	onLastCaptureAreaChanged,
	saveLastCaptureArea,
	selectLastCaptureArea,
} from "./lastArea";

const area = { displayId: 2, x: -700, y: 100, width: 400, height: 250 };
beforeEach(() => {
	f.store.clear();
	vi.clearAllMocks();
	f.recording = false;
});
describe("remembered capture area", () => {
	it("persists only the validated rectangle and notifies both the HUD and menu", () => {
		const listener = vi.fn();
		const off = onLastCaptureAreaChanged(listener);
		saveLastCaptureArea(area);
		expect(f.store.get(LAST_CAPTURE_AREA_SETTING)).toEqual(area);
		expect(listener).toHaveBeenCalledOnce();
		expect(f.send).toHaveBeenCalledWith("last-capture-area-changed", area);
		off();
		saveLastCaptureArea(area);
		expect(listener).toHaveBeenCalledOnce();
	});
	it("selects the exact area on a secondary display", () => {
		saveLastCaptureArea(area);
		const result = selectLastCaptureArea();
		expect(result).toMatchObject({
			success: true,
			source: {
				id: "area:2",
				display_id: "2",
				area: { x: -700, y: 100, width: 400, height: 250 },
			},
		});
		expect(f.select).toHaveBeenCalledOnce();
		expect(f.send).toHaveBeenLastCalledWith(
			"selected-source-changed",
			f.select.mock.calls[0][0],
		);
		f.recording = true;
		expect(selectLastCaptureArea().success).toBe(false);
	});
	it.each([
		null,
		{},
		{ ...area, displayId: 3 },
		{ ...area, x: -900 },
		{ ...area, height: 10 },
		{ ...area, width: NaN },
	])("rejects unavailable coordinates %j", (value) => {
		f.store.set(LAST_CAPTURE_AREA_SETTING, value);
		expect(getValidatedLastCaptureArea()).toBeNull();
		expect(selectLastCaptureArea().success).toBe(false);
		expect(f.select).not.toHaveBeenCalled();
	});
	it("respects the opt-out on both reads and writes", () => {
		saveLastCaptureArea(area);
		f.store.set(REMEMBER_LAST_AREA_SETTING, false);
		saveLastCaptureArea({ ...area, width: 100 });
		expect(getValidatedLastCaptureArea()).toBeNull();
		expect(f.store.get(LAST_CAPTURE_AREA_SETTING)).toEqual(area);
	});
});
