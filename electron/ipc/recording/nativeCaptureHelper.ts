import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { BrowserWindow } from "electron";
import { ipcState } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import { emitRecordingInterrupted } from "./events";
import type { NativeCaptureView } from "./nativeCaptureTypes";
import { type StopWatchdogOptions, watchStoppingProcess } from "./stopWatchdog";

// The ScreenCaptureKit helper's stdout protocol: start, pause/resume and stop markers.

type HelperOutputWait<T> = {
	timeoutMs: number;
	timeoutMessage: string;
	/** Reads the stdout seen so far; null until the awaited output arrived. */
	match: (stdout: string) => { value: T } | null;
	exitMessage: (code: number | null) => string;
};

/** Waits for the helper to print what `wait.match` looks for, failing on timeout, error or exit. */
function waitForHelperOutput<T>(
	process: ChildProcessWithoutNullStreams,
	wait: HelperOutputWait<T>,
) {
	return new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => {
			cleanup();
			reject(new Error(wait.timeoutMessage));
		}, wait.timeoutMs);

		let stdoutBuffer = "";
		const onStdout = (chunk: Buffer) => {
			stdoutBuffer += chunk.toString();
			const matched = wait.match(stdoutBuffer);
			if (matched) {
				cleanup();
				resolve(matched.value);
			}
		};
		const onError = (error: Error) => {
			cleanup();
			reject(error);
		};
		const onExit = (code: number | null) => {
			cleanup();
			reject(new Error(wait.exitMessage(code)));
		};
		const cleanup = () => {
			clearTimeout(timer);
			process.stdout.off("data", onStdout);
			process.off("error", onError);
			process.off("exit", onExit);
		};

		process.stdout.on("data", onStdout);
		process.once("error", onError);
		process.once("exit", onExit);
	});
}

/** The helper's output so far: what an exit before the start reports. */
type HelperOutput = Pick<NativeCaptureView, "output">;

export function waitForNativeCaptureStart(
	process: ChildProcessWithoutNullStreams,
	session: HelperOutput,
) {
	return waitForHelperOutput(process, {
		timeoutMs: 12000,
		timeoutMessage: "Timed out waiting for ScreenCaptureKit recorder to start",
		match: (stdout) => {
			// A pipe chunk can end in the middle of the timestamp. Wait for its line.
			const readiness = /(?:^|\n)Recording started(?:[ \t]+(\d+))?\r?\n/.exec(stdout);
			if (!readiness) return null;
			const captureEpochMs = Number(readiness[1]);
			return {
				value:
					Number.isSafeInteger(captureEpochMs) && captureEpochMs > 0
						? captureEpochMs
						: Date.now(),
			};
		},
		exitMessage: (code) =>
			session.output.trim() ||
			`Native capture helper exited before recording started (code ${code ?? "unknown"})`,
	});
}

export function waitForNativeCaptureCommand(
	process: ChildProcessWithoutNullStreams,
	marker: "Recording paused" | "Recording resumed",
) {
	return waitForHelperOutput<void>(process, {
		timeoutMs: 5000,
		timeoutMessage: `Timed out waiting for ScreenCaptureKit helper: ${marker}`,
		match: (stdout) => (stdout.includes(marker) ? { value: undefined } : null),
		exitMessage: (code) =>
			`Native capture helper exited before ${marker.toLowerCase()} (code ${code ?? "unknown"})`,
	});
}

/**
 * Where the helper left the recording once it exited: the path it reported, else (after a
 * clean exit) the requested target. Throws with the helper's output when there is none.
 */
function getNativeCaptureStopOutputPath(
	session: Pick<NativeCaptureView, "output" | "targetPath">,
	code: number | null,
	timedOut: boolean,
): string {
	const output = session.output.trim();
	const reportedPath = /Recording stopped\. Output path: (.+)/.exec(session.output)?.[1];
	if (reportedPath) {
		return reportedPath.trim();
	}
	if (timedOut) {
		const detail = output ? `: ${output}` : "";
		throw new Error(
			`ScreenCaptureKit helper stopped making progress while finalizing and was terminated${detail}`,
		);
	}
	if (code === 0 && session.targetPath) {
		return session.targetPath;
	}
	throw new Error(output || `Native capture helper exited with code ${code ?? "unknown"}`);
}

export function waitForNativeCaptureStop(
	process: ChildProcessWithoutNullStreams,
	session: Pick<NativeCaptureView, "output" | "targetPath">,
	options?: Omit<StopWatchdogOptions, "label">,
) {
	return new Promise<string>((resolve, reject) => {
		const onClose = (code: number | null) => {
			cleanup();
			try {
				resolve(getNativeCaptureStopOutputPath(session, code, watchdog.timedOut));
			} catch (error) {
				reject(error);
			}
		};

		const onError = (error: Error) => {
			cleanup();
			reject(error);
		};

		const cleanup = () => {
			watchdog.dispose();
			process.off("close", onClose);
			process.off("error", onError);
		};

		const watchdog = watchStoppingProcess(
			process,
			{ ...options, label: "ScreenCaptureKit helper" },
			(error) => {
				cleanup();
				reject(error);
			},
		);
		process.once("close", onClose);
		process.once("error", onError);
	});
}

/** Tells every window that the helper stopped recording on its own, and why. */
export function reportNativeCaptureInterrupted(helperOutput: string) {
	const sourceName = ipcState.selectedSource?.name ?? "Screen";
	BrowserWindow.getAllWindows().forEach((window) => {
		if (!window.isDestroyed()) {
			ipc.send(window.webContents, "recording-state-changed", {
				recording: false,
				sourceName,
			});
		}
	});

	const streamStoppedMatch = /STREAM_STOPPED:\s*(.+)/.exec(helperOutput);
	const reason = getCaptureInterruptionReason(helperOutput, streamStoppedMatch !== null);
	const message =
		reason === "window-unavailable"
			? "The selected window is no longer capturable. Please reselect a window."
			: streamStoppedMatch?.[1]?.trim() || "Recording stopped unexpectedly.";

	emitRecordingInterrupted(reason, message);
}

function getCaptureInterruptionReason(helperOutput: string, streamStopped: boolean) {
	if (helperOutput.includes("WINDOW_UNAVAILABLE")) return "window-unavailable";
	return streamStopped ? "stream-stopped" : "capture-stopped";
}
