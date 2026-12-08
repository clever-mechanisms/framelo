import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
	ipcState,
	setCachedNativeMacWindowSources,
	setCachedNativeMacWindowSourcesAtMs,
} from "../../ipcCore/state";
import type { NativeMacWindowSource, SelectedSource, WindowBounds } from "../../ipcCore/types";
import { parseWindowId } from "../../ipcCore/utils";
import { ensureNativeWindowListBinary } from "../paths/binaries";
import { cursorCaptureSession } from "./captureSession";

import {
	startTrackedWindowStream,
	stopTrackedWindowStream,
	streamedBoundsFresh,
} from "./trackedWindowStream";

export {
	applyTrackedWindowBounds,
	attachTrackedWindowBoundsStream,
	parseWindowBoundsLine,
} from "./trackedWindowStream";

const execFileAsync = promisify(execFile);

let pendingNativeMacWindowSources: Promise<NativeMacWindowSource[]> | null = null;

export async function getNativeMacWindowSources(options?: { maxAgeMs?: number }) {
	const maxAgeMs = options?.maxAgeMs ?? 5000;
	const now = Date.now();
	if (
		ipcState.cachedNativeMacWindowSources &&
		now - ipcState.cachedNativeMacWindowSourcesAtMs < maxAgeMs
	) {
		return ipcState.cachedNativeMacWindowSources;
	}

	// A listing that is still running is newer than any cached one, so share it
	// instead of spawning another helper next to it.
	if (pendingNativeMacWindowSources) {
		return pendingNativeMacWindowSources;
	}

	const pending = listNativeMacWindowSources(now);
	pendingNativeMacWindowSources = pending;
	try {
		return await pending;
	} finally {
		if (pendingNativeMacWindowSources === pending) {
			pendingNativeMacWindowSources = null;
		}
	}
}

async function listNativeMacWindowSources(now: number) {
	try {
		const binaryPath = await ensureNativeWindowListBinary();
		const { stdout } = await execFileAsync(binaryPath, [], {
			timeout: 30000,
			maxBuffer: 10 * 1024 * 1024,
		});

		const parsed = JSON.parse(stdout);
		if (!Array.isArray(parsed)) {
			return [] as NativeMacWindowSource[];
		}

		const entries = parsed.filter((entry: unknown): entry is NativeMacWindowSource => {
			if (!entry || typeof entry !== "object") {
				return false;
			}

			const candidate = entry as Partial<NativeMacWindowSource>;
			return typeof candidate.id === "string" && typeof candidate.name === "string";
		});

		setCachedNativeMacWindowSources(entries);
		setCachedNativeMacWindowSourcesAtMs(now);
		return entries;
	} catch {
		return ipcState.cachedNativeMacWindowSources ?? ([] as NativeMacWindowSource[]);
	}
}

/** On-screen windows ordered front to back, for finding the window under a point. */
export async function getNativeMacWindowsFrontToBack(options?: {
	strict?: boolean;
}): Promise<NativeMacWindowSource[]> {
	try {
		const binaryPath = await ensureNativeWindowListBinary();
		const { stdout } = await execFileAsync(binaryPath, ["--z-order"], {
			timeout: 10000,
			maxBuffer: 10 * 1024 * 1024,
		});
		const parsed: unknown = JSON.parse(stdout);
		if (!Array.isArray(parsed)) {
			if (options?.strict) throw new Error("Unable to read window positions.");
			return [];
		}
		return parsed.filter(
			(entry): entry is NativeMacWindowSource =>
				Boolean(entry) &&
				typeof entry === "object" &&
				typeof (entry as NativeMacWindowSource).id === "string",
		);
	} catch (error) {
		if (options?.strict)
			throw new Error(
				"Unable to detect windows. Check screen recording permission and try again.",
			);
		console.warn("Failed to list windows front to back:", error);
		return [];
	}
}

function getWindowBoundsFromNativeSource(
	source?: NativeMacWindowSource | null,
): WindowBounds | null {
	if (!source) {
		return null;
	}

	const { x, y, width, height } = source;
	if (
		typeof x !== "number" ||
		!Number.isFinite(x) ||
		typeof y !== "number" ||
		!Number.isFinite(y) ||
		typeof width !== "number" ||
		!Number.isFinite(width) ||
		typeof height !== "number" ||
		!Number.isFinite(height)
	) {
		return null;
	}

	if (width <= 0 || height <= 0) {
		return null;
	}

	return { x, y, width, height };
}

async function resolveMacWindowBounds(source: SelectedSource): Promise<WindowBounds | null> {
	const windowId = parseWindowId(source.id);
	if (!windowId) {
		return null;
	}

	try {
		const nativeSources = await getNativeMacWindowSources({ maxAgeMs: 250 });
		const matchedSource = nativeSources.find((entry) => parseWindowId(entry.id) === windowId);
		return getWindowBoundsFromNativeSource(matchedSource);
	} catch {
		return null;
	}
}

// The window list helper spawns a process and queries ScreenCaptureKit, so poll
// it about once a second.
export const WINDOW_BOUNDS_POLL_INTERVAL_MS = 1000;

let windowBoundsCaptureEnabled = false;
let windowBoundsCaptureGeneration = 0;
let windowBoundsRefreshInFlight: { generation: number; promise: Promise<void> } | null = null;

export function stopWindowBoundsCapture() {
	stopTrackedWindowStream();
	windowBoundsCaptureEnabled = false;
	// Results of lookups started before this stop must not repopulate the bounds.
	windowBoundsCaptureGeneration += 1;
	cursorCaptureSession.stopPollingWindowBounds();
	cursorCaptureSession.setWindowBounds(null);
}

/** Refreshes the selected window bounds, skipping the call while a lookup is still running. */
function refreshSelectedWindowBounds(): Promise<void> {
	if (streamedBoundsFresh()) return Promise.resolve();
	const generation = windowBoundsCaptureGeneration;
	if (windowBoundsRefreshInFlight?.generation === generation) {
		return windowBoundsRefreshInFlight.promise;
	}

	const source = ipcState.selectedSource;
	if (!source?.id?.startsWith("window:")) {
		cursorCaptureSession.setWindowBounds(null);
		return Promise.resolve();
	}

	const promise = (async () => {
		let bounds: WindowBounds | null = null;
		try {
			bounds = await resolveMacWindowBounds(source);
		} catch {
			bounds = null;
		}
		if (generation === windowBoundsCaptureGeneration && !streamedBoundsFresh()) {
			cursorCaptureSession.setWindowBounds(bounds);
		}
	})().finally(() => {
		if (windowBoundsRefreshInFlight?.promise === promise) {
			windowBoundsRefreshInFlight = null;
		}
	});
	windowBoundsRefreshInFlight = { generation, promise };
	return promise;
}

function scheduleWindowBoundsRefresh() {
	cursorCaptureSession.stopPollingWindowBounds();
	cursorCaptureSession.pollWindowBounds(
		setInterval(() => {
			void refreshSelectedWindowBounds();
		}, WINDOW_BOUNDS_POLL_INTERVAL_MS),
	);
}

export function startWindowBoundsCapture() {
	stopWindowBoundsCapture();

	if (!ipcState.selectedSource?.id?.startsWith("window:")) {
		return;
	}

	windowBoundsCaptureEnabled = true;
	startTrackedWindowStream();
	void refreshSelectedWindowBounds();
	scheduleWindowBoundsRefresh();
}

/** Stops polling while recording is paused but keeps the last bounds for the resume sample. */
export function suspendWindowBoundsCapture() {
	cursorCaptureSession.stopPollingWindowBounds();
}

/** Restarts polling after a pause; resolves once fresh bounds have been read. */
export function resumeWindowBoundsCapture(): Promise<void> {
	if (!windowBoundsCaptureEnabled || cursorCaptureSession.windowBoundsPolling) {
		return Promise.resolve();
	}

	scheduleWindowBoundsRefresh();
	return refreshSelectedWindowBounds();
}
