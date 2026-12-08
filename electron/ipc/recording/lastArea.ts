import { BrowserWindow } from "electron";
import {
	LAST_CAPTURE_AREA_SETTING,
	REMEMBER_LAST_AREA_SETTING,
	type SavedCaptureArea,
} from "../../../shared/domain/appShell";
import { readAppSetting, writeAppSetting } from "../../appSettingsStore";
import { setSelectedSource } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import { getScreen } from "../../ipcCore/utils";
import { cursorCaptureSession } from "../cursor/captureSession";
import { createAreaSource, normalizeCapturePick } from "../sourceArea";

function validated(value: unknown): SavedCaptureArea | null {
	if (!value || typeof value !== "object") return null;
	const candidate = value as SavedCaptureArea;
	const pick = normalizeCapturePick(
		{ ...candidate, kind: "area" },
		getScreen().getAllDisplays(),
		[],
	);
	if (!pick || pick.kind !== "area") return null;
	const { displayId, x, y, width, height } = pick;
	if (
		x !== candidate.x ||
		y !== candidate.y ||
		width !== candidate.width ||
		height !== candidate.height
	)
		return null;
	return { displayId, x, y, width, height };
}

export function getValidatedLastCaptureArea() {
	return readAppSetting(REMEMBER_LAST_AREA_SETTING) === false
		? null
		: validated(readAppSetting(LAST_CAPTURE_AREA_SETTING));
}

const listeners = new Set<() => void>();
export function onLastCaptureAreaChanged(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function notifyLastCaptureAreaChanged() {
	const area = getValidatedLastCaptureArea();
	for (const win of BrowserWindow.getAllWindows()) {
		if (!win.isDestroyed()) ipc.send(win.webContents, "last-capture-area-changed", area);
	}
	for (const listener of listeners) listener();
}

export function saveLastCaptureArea(area: SavedCaptureArea) {
	if (readAppSetting(REMEMBER_LAST_AREA_SETTING) === false) return;
	const saved = validated(area);
	if (!saved) return;
	try {
		writeAppSetting(LAST_CAPTURE_AREA_SETTING, saved);
		notifyLastCaptureAreaChanged();
	} catch (error) {
		console.warn("Could not remember the selected recording area", error);
	}
}

export function selectLastCaptureArea() {
	const area = getValidatedLastCaptureArea();
	if (!area || cursorCaptureSession.active)
		return { success: false as const, message: "The last capture area is unavailable." };
	const source = createAreaSource({ ...area, kind: "area", record: false });
	setSelectedSource(source);
	for (const win of BrowserWindow.getAllWindows()) {
		if (!win.isDestroyed()) ipc.send(win.webContents, "selected-source-changed", source);
	}
	return { success: true as const, source };
}
