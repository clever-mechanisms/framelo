import { systemPreferences } from "electron";
import type { CapturePickerWindow } from "../ipcCore/types";
import { getNativeMacWindowsFrontToBack } from "./cursor/bounds";

export async function listCapturePickerWindows(): Promise<CapturePickerWindow[]> {
	if (systemPreferences.getMediaAccessStatus("screen") !== "granted")
		throw new Error("Allow screen recording in System Settings before picking a window.");
	const entries = await getNativeMacWindowsFrontToBack({ strict: true });
	return entries
		.filter(
			(entry) =>
				entry.ownerPid !== process.pid &&
				[entry.x, entry.y, entry.width, entry.height].every(Number.isFinite) &&
				(entry.width ?? 0) > 0 &&
				(entry.height ?? 0) > 0,
		)
		.map((entry) => ({
			id: entry.id,
			appName: entry.appName ?? "",
			title: entry.windowTitle ?? entry.name,
			display_id: entry.display_id,
			x: entry.x!,
			y: entry.y!,
			width: entry.width!,
			height: entry.height!,
		}));
}
