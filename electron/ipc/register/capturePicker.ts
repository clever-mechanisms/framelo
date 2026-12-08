import type { InvokeResult } from "../../../shared/ipc/contract";
import { setSelectedSource } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import type { CapturePick, CapturePickerWindow, SelectedSource } from "../../ipcCore/types";
import { getScreen } from "../../ipcCore/utils";
import {
	closeCapturePickerWindows,
	createCapturePickerWindows,
	isCapturePickerWebContents,
} from "../../windows";
import { listCapturePickerWindows } from "../capturePickerSources";
import { validateCaptureSource } from "../captureSelection";
import { stopWindowBoundsCapture } from "../cursor/bounds";
import { cursorCaptureSession } from "../cursor/captureSession";
import { createAreaSource, createWindowSource, normalizeCapturePick } from "../sourceArea";
import { getDesktopSources } from "../sources/desktopSources";
import { getScreenSourceIdForDisplay } from "../sources/sourceMapping";
import { broadcastSelectedSourceChange, rememberAreaSource } from "./sources";

/** The same source the screen list offers for this display. */
export async function createScreenSource(displayId: number): Promise<SelectedSource | null> {
	const displays = getScreen().getAllDisplays();
	const index = displays.findIndex((display) => display.id === displayId);
	if (index < 0) return null;
	const sources = await getDesktopSources(
		{
			types: ["screen"],
			thumbnailSize: { width: 0, height: 0 },
		},
		{ strict: true },
	);
	const matched =
		sources.find((source) => source.display_id === String(displayId)) ??
		(sources.length === displays.length ? sources[index] : undefined);
	const isPrimary = getScreen().getPrimaryDisplay().id === displayId;
	return {
		id: getScreenSourceIdForDisplay({
			displayId: String(displayId),
			matchedSourceId: matched?.id,
		}),
		name: isPrimary ? `Screen ${index + 1} (Primary)` : `Screen ${index + 1}`,
		display_id: String(displayId),
		sourceType: "screen",
	};
}

/**
 * The capture picker covers every display: hovering highlights the window under
 * the cursor, a click picks that window or the whole screen, and a drag draws an
 * area. The pick becomes the selected source.
 */
export function registerCapturePickerHandlers() {
	let resolvePendingPick: ((pick: CapturePick | null) => void) | null = null;
	let pickableWindows: Promise<CapturePickerWindow[]> = Promise.resolve([]);

	const finishPick = (pick: CapturePick | null) => {
		const resolve = resolvePendingPick;
		resolvePendingPick = null;
		resolve?.(pick);
	};

	let activePick: Promise<InvokeResult<"pick-capture-target">> | null = null;
	const pickTarget = async () => {
		if (cursorCaptureSession.active) return { success: false, canceled: true };
		finishPick(null);
		// List windows while the overlays load. Overlays stay hidden until their
		// picker context (which awaits this listing) arrives, and the app's own
		// windows are excluded from the listing, so nothing covers the windows
		// being listed. A failed listing or a recording that starts meanwhile
		// closes the still-hidden overlays.
		const windowListing = listCapturePickerWindows();
		pickableWindows = windowListing.catch(() => []);
		let listingError: unknown = null;
		const pick = await new Promise<CapturePick | null>((resolve) => {
			resolvePendingPick = resolve;
			// Closing an overlay without confirming cancels the pick.
			createCapturePickerWindows(() => finishPick(null));
			windowListing.then(
				() => {
					if (cursorCaptureSession.active) finishPick(null);
				},
				(error: unknown) => {
					listingError = error;
					finishPick(null);
				},
			);
		});
		closeCapturePickerWindows();
		if (listingError) throw listingError;
		if (!pick || cursorCaptureSession.active) {
			return { success: false, canceled: true };
		}

		let source: SelectedSource | null;
		if (pick.kind === "area") {
			source = createAreaSource(pick);
		} else if (pick.kind === "window") {
			const window = (await pickableWindows).find((entry) => entry.id === pick.windowId);
			source = window ? createWindowSource(window) : null;
		} else {
			source = await createScreenSource(pick.displayId);
		}
		if (source) source = await validateCaptureSource(source, await windowListing);
		if (!source) {
			return { success: false, message: "That window or screen is no longer available." };
		}

		if (cursorCaptureSession.active) return { success: false, canceled: true };
		// Recording brings the selected window forward; selection need not wait for it.
		if (pick.kind === "area") rememberAreaSource(source);
		setSelectedSource(source);
		broadcastSelectedSourceChange();
		stopWindowBoundsCapture();
		return { success: true, source };
	};
	ipc.handle("pick-capture-target", () => {
		if (cursorCaptureSession.active) return { success: false, canceled: true };
		activePick ??= pickTarget()
			.catch((error) => {
				finishPick(null);
				closeCapturePickerWindows();
				return {
					success: false,
					message:
						error instanceof Error
							? error.message
							: "Unable to open the source picker.",
				};
			})
			.finally(() => {
				activePick = null;
			});
		return activePick;
	});

	ipc.handle("complete-capture-pick", async (event, input: unknown) => {
		if (!isCapturePickerWebContents(event.sender)) return;
		if (!input || cursorCaptureSession.active) {
			finishPick(null);
			return;
		}
		const displays = getScreen()
			.getAllDisplays()
			.map((display) => ({ id: display.id, bounds: display.bounds }));
		finishPick(
			normalizeCapturePick(
				input && typeof input === "object" ? { ...input, record: false } : input,
				displays,
				await pickableWindows,
			),
		);
	});

	ipc.handle("get-capture-picker-context", async (event, displayId: unknown) => {
		if (!isCapturePickerWebContents(event.sender)) throw new Error("Unknown picker window.");
		const display = getScreen()
			.getAllDisplays()
			.find((entry) => entry.id === Number(displayId));
		if (!display) {
			return {
				displayBounds: null,
				lastArea: null,
				windows: [],
				cursor: null,
			};
		}
		const { x, y, width, height } = display.bounds;
		const windows = (await pickableWindows).filter(
			(window) =>
				window.x < x + width &&
				window.x + window.width > x &&
				window.y < y + height &&
				window.y + window.height > y,
		);
		return {
			displayBounds: display.bounds,
			lastArea: null,
			windows,
			cursor: getScreen().getCursorScreenPoint(),
		};
	});
}
