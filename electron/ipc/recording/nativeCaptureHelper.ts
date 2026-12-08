import type { ChildProcessWithoutNullStreams } from "node:child_process";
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

export function isSystemStopSharingInterruption(output: string) {
	return /STREAM_STOPPED:[^\r\n]*(?:stopped by the (?:user|system)|user stopped|stop sharing|userstopped|-3808)/i.test(
		output,
	);
}

function getCaptureInterruptionReason(output: string) {
	if (output.includes("WINDOW_UNAVAILABLE")) return "window-unavailable";
	if (isSystemStopSharingInterruption(output)) return "system-stop-sharing";
	return /STREAM_STOPPED:/i.test(output) ? "stream-stopped" : "capture-stopped";
}

export function reportNativeCaptureInterrupted(
	output: string,
	notify: (info: { reason: string; message: string }) => void,
) {
	const reason = getCaptureInterruptionReason(output);
	const messages: Record<string, string> = {
		"window-unavailable":
			"The selected window is no longer capturable. Please reselect a window.",
		"system-stop-sharing":
			"Recording stopped from macOS screen sharing controls. Saving your recording…",
	};
	const message =
		messages[reason] ??
		/STREAM_STOPPED:[ \t]*(.+)/i.exec(output)?.[1]?.trim() ??
		"Recording stopped unexpectedly.";
	notify({ reason, message });
	emitRecordingInterrupted(reason, message);
}
