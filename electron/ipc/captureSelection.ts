import { ipcState } from "../ipcCore/state";
import type { CapturePickerWindow, SelectedSource } from "../ipcCore/types";
import { getScreen } from "../ipcCore/utils";
import { listCapturePickerWindows } from "./capturePickerSources";
import {
	createAreaSource,
	createWindowSource,
	getSourceArea,
	normalizeCapturePick,
} from "./sourceArea";
import { getDesktopSources } from "./sources/desktopSources";

/**
 * Revalidate identity and geometry; never substitute a broader capture source.
 * `knownWindows` is a window listing the caller just fetched, which spares a
 * second native window-list spawn when validating a window source.
 */
export async function validateCaptureSource(
	candidate: unknown,
	knownWindows?: CapturePickerWindow[],
): Promise<SelectedSource | null> {
	if (!candidate || typeof candidate !== "object") return null;
	const source = candidate as Partial<SelectedSource>;
	if (typeof source.id !== "string" || typeof source.name !== "string") return null;
	if (source.id.startsWith("window:")) {
		const windows = knownWindows ?? (await listCapturePickerWindows());
		const match = windows.find(
			(entry) =>
				entry.id === source.id &&
				(entry.title || entry.appName || "Window") ===
					(source.windowTitle ?? source.name) &&
				(!source.appName || entry.appName === source.appName),
		);
		return match ? createWindowSource(match) : null;
	}
	const display = getScreen()
		.getAllDisplays()
		.find((entry) => String(entry.id) === source.display_id);
	if (!display) return null;
	if (source.id.startsWith("area:")) {
		const area = getSourceArea(source as SelectedSource);
		if (!area) return null;
		const normalized = normalizeCapturePick(
			{ ...area, kind: "area", displayId: display.id, record: false },
			[{ id: display.id, bounds: display.bounds }],
			[],
		);
		// A changed display must invalidate the area rather than silently resize it.
		if (
			!normalized ||
			normalized.kind !== "area" ||
			["x", "y", "width", "height"].some(
				(key) => normalized[key as keyof typeof area] !== area[key as keyof typeof area],
			)
		)
			return null;
		return createAreaSource(normalized);
	}
	if (!source.id.startsWith("screen:")) return null;
	const sources = await getDesktopSources(
		{ types: ["screen"], thumbnailSize: { width: 0, height: 0 } },
		{ strict: true },
	);
	const match = sources.find(
		(entry) => entry.id === source.id && entry.display_id === source.display_id,
	);
	return match
		? { id: match.id, name: match.name, display_id: match.display_id, sourceType: "screen" }
		: null;
}

/** A new main process starts unselected; old saved preferences are never restored. */
export function getSessionCaptureSource(): SelectedSource | null {
	return ipcState.selectedSource;
}
