import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { spawn } from "node:child_process";
import type { NativeMacRecordingOptions, SelectedSource, WindowBounds } from "../../ipcCore/types";
import { getCountdownController } from "../countdown";
import { discardNativeMacCaptureOutput, recoverNativeMacCaptureOutput } from "./mac";
import {
	isSystemStopSharingInterruption,
	reportNativeCaptureInterrupted,
	waitForNativeCaptureCommand,
	waitForNativeCaptureStart,
} from "./nativeCaptureHelper";
import {
	finishNativeCaptureStart,
	handleNativeCaptureStartFailure,
	type NativeCaptureLaunch,
	prepareNativeScreenCapture,
} from "./nativeCaptureStart";
import { stopActiveNativeScreenCapture } from "./nativeCaptureStop";
import type {
	NativeCaptureOutputs,
	NativeCaptureSessionControl,
	NativeCaptureView,
} from "./nativeCaptureTypes";

export type { NativeCaptureOutputs, NativeCaptureView };

const PAUSE_COMMANDS = {
	pause: { marker: "Recording paused", failure: "Failed to pause native screen recording" },
	resume: { marker: "Recording resumed", failure: "Failed to resume native screen recording" },
} as const;

const WINDOW_BOUNDS_PREFIX = "WINDOW_BOUNDS:";

function isWindowBoundsCandidate(line: string) {
	const trimmed = line.replace(/\r$/, "");
	return (
		trimmed.length > 0 &&
		(trimmed.startsWith(WINDOW_BOUNDS_PREFIX) || WINDOW_BOUNDS_PREFIX.startsWith(trimmed))
	);
}

/**
 * The one ScreenCaptureKit capture the main process runs at a time: its helper process,
 * what the helper printed, and the files it writes. It starts, pauses, stops, recovers and
 * discards that capture; everything else only reads it.
 */
export class NativeCaptureSession implements NativeCaptureSessionControl {
	#interrupted: NativeCaptureView | null = null;
	#lastSystemStopSharingPath: string | null = null;
	#recovery: ReturnType<typeof recoverNativeMacCaptureOutput> | null = null;
	#listeners = new Set<(info: { reason: string; message: string }) => void>();
	onInterrupted(listener: (info: { reason: string; message: string }) => void) {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}
	#active = false;
	#process: ChildProcessWithoutNullStreams | null = null;
	#output = "";
	#pendingStdout = "";
	#latestWindowBoundsLine = "";
	#targetPath: string | null = null;
	#systemAudioPath: string | null = null;
	#microphonePath: string | null = null;
	#stopRequested = false;
	#paused = false;

	get active() {
		return this.#active;
	}
	get process() {
		return this.#process;
	}
	get output() {
		return this.#pendingStdout && !isWindowBoundsCandidate(this.#pendingStdout)
			? this.#output + this.#pendingStdout
			: this.#output;
	}
	get latestWindowBoundsOutput() {
		return (
			this.#latestWindowBoundsLine +
			(isWindowBoundsCandidate(this.#pendingStdout) ? this.#pendingStdout : "")
		);
	}
	get targetPath() {
		return this.#targetPath;
	}
	get systemAudioPath() {
		return this.#systemAudioPath;
	}
	get microphonePath() {
		return this.#microphonePath;
	}
	/** Stop sent the helper "stop"; its exit is expected from then on. */
	get stopRequested() {
		return this.#stopRequested;
	}

	/** Spawns the helper and waits until it records; a failed start kills the helper again. */
	async start(
		source: SelectedSource,
		options: NativeMacRecordingOptions | undefined,
		visibleWindowBounds: WindowBounds | null,
	) {
		if (this.#recovery || this.#interrupted)
			return { success: false, message: "The previous recording is still being saved." };
		this.#discardStaleProcess();
		if (this.#process) {
			return { success: false, message: "A native screen recording is already active." };
		}

		let helper: ChildProcessWithoutNullStreams | null = null;
		try {
			const prepared = await prepareNativeScreenCapture(source, options, visibleWindowBounds);
			if ("refused" in prepared) return prepared.refused;
			helper = this.#launch(prepared, options);
			const captureStartedAtMs = await waitForNativeCaptureStart(helper, this);
			this.#active = true;
			return finishNativeCaptureStart(this, source, options, prepared, captureStartedAtMs);
		} catch (error) {
			return handleNativeCaptureStartFailure(this, error, source, helper);
		}
	}

	wasStoppedFromSharingControls(videoPath: string) {
		return this.#lastSystemStopSharingPath === videoPath;
	}

	/** Stops the active capture, or recovers the output of one that already ended. */
	async stop() {
		if (this.#active) return stopActiveNativeScreenCapture(this);
		const recovered = await this.recover();
		return recovered ?? { success: false, message: "No native screen recording is active." };
	}

	/** Pauses or resumes the helper; nothing to do when it already is in that state. */
	async setPaused(paused: boolean) {
		const captureProcess = this.#process;
		if (!this.#active || !captureProcess) {
			return { success: false, message: "No native screen recording is active." };
		}
		if (this.#paused === paused) {
			return { success: true };
		}

		const command = paused ? "pause" : "resume";
		try {
			const commandApplied = waitForNativeCaptureCommand(
				captureProcess,
				PAUSE_COMMANDS[command].marker,
			);
			captureProcess.stdin.write(`${command}\n`);
			await commandApplied;
			this.#paused = paused;
			return { success: true };
		} catch (error) {
			return {
				success: false,
				message: PAUSE_COMMANDS[command].failure,
				error: String(error),
			};
		}
	}

	/** Finalizes the files of a capture that ended without a Stop; null when there are none. */
	recover() {
		const interrupted = this.#interrupted;
		this.#recovery ??= recoverNativeMacCaptureOutput(interrupted ?? this).finally(() => {
			this.#recovery = null;
			if (this.#interrupted === interrupted) this.#interrupted = null;
		});
		return this.#recovery;
	}

	/** Deletes the files of a capture that ended; false while one runs or when there are none. */
	async discard() {
		if (this.#recovery) await this.#recovery;
		const interrupted = this.#interrupted;
		const discarded = await discardNativeMacCaptureOutput(interrupted ?? this);
		if (this.#interrupted === interrupted) this.#interrupted = null;
		if (!discarded) return false;
		// File removal yields: leave the files of a capture that started meanwhile.
		if (this.#lastSystemStopSharingPath === discarded.videoPath)
			this.#lastSystemStopSharingPath = null;
		if (this.#targetPath === discarded.videoPath) this.#targetPath = null;
		if (this.#systemAudioPath === discarded.systemAudioPath) this.#systemAudioPath = null;
		if (this.#microphonePath === discarded.microphonePath) this.#microphonePath = null;
		return true;
	}

	/** Starts tracking a capture that writes `outputs`, before its helper spawns. */
	begin(outputs: NativeCaptureOutputs) {
		this.#interrupted = null;
		this.#lastSystemStopSharingPath = null;
		this.#output = "";
		this.#pendingStdout = "";
		this.#latestWindowBoundsLine = "";
		this.#targetPath = outputs.outputPath;
		this.#systemAudioPath = outputs.systemAudioOutputPath;
		this.#microphonePath = outputs.microphoneOutputPath;
		this.#stopRequested = false;
		this.#paused = false;
	}

	/** The helper started without a microphone: the renderer records it instead. */
	dropMicrophone() {
		this.#microphonePath = null;
	}

	/** Marks the helper's coming exit as expected, just before Stop tells it to stop. */
	requestStop() {
		this.#stopRequested = true;
	}

	/** Clears every piece of capture state once a capture ends or fails to start. */
	reset() {
		this.#interrupted = null;
		this.#lastSystemStopSharingPath = null;
		this.#active = false;
		this.#process = null;
		this.#pendingStdout = "";
		this.#latestWindowBoundsLine = "";
		this.#targetPath = null;
		this.#systemAudioPath = null;
		this.#microphonePath = null;
		this.#stopRequested = false;
		this.#paused = false;
	}

	#recordStdoutLine(line: string) {
		if (line.replace(/\r$/, "").startsWith(WINDOW_BOUNDS_PREFIX)) {
			this.#latestWindowBoundsLine = `${line}\n`;
			return;
		}
		this.#output += `${line}\n`;
	}

	#flushPendingStdout() {
		if (!this.#pendingStdout) return;
		const tail = this.#pendingStdout;
		this.#pendingStdout = "";
		this.#recordStdoutLine(tail);
	}

	#launch(launch: NativeCaptureLaunch, options: NativeMacRecordingOptions | undefined) {
		this.begin(launch.outputs);
		const helper = spawn(launch.helperPath, [JSON.stringify(launch.config)], {
			cwd: launch.recordingsDir,
			stdio: ["pipe", "pipe", "pipe"],
		});
		this.#process = helper;
		helper.once("close", () => {
			if (this.#process === helper) {
				this.#flushPendingStdout();
				this.#onHelperClosed();
			}
		});
		if (options?.prepareCountdown) {
			// The helper takes ~200 ms to deliver its first frame; the countdown
			// window loads in that time instead of after the helper is ready.
			getCountdownController().prepare();
		}

		const appendStdout = (chunk: Buffer) => {
			if (this.#process !== helper) return;
			const lines = (this.#pendingStdout + chunk.toString()).split("\n");
			this.#pendingStdout = lines.pop() ?? "";
			for (const line of lines) this.#recordStdoutLine(line);
		};
		const flushStdout = () => {
			if (this.#process === helper) this.#flushPendingStdout();
		};
		const appendStderr = (chunk: Buffer) => {
			if (this.#process !== helper) return;
			this.#output += chunk.toString();
		};
		helper.stdout.on("data", appendStdout);
		helper.stdout.once("end", flushStdout);
		helper.stderr.on("data", appendStderr);
		return helper;
	}

	/** A helper that exits while recording, without a Stop, interrupted the recording. */
	#onHelperClosed() {
		const wasActive = this.#active;
		this.#process = null;
		if (!wasActive || this.#stopRequested) {
			return;
		}

		// Release the live helper but keep an immutable view of its files for recovery or discard.
		const interrupted: NativeCaptureView = {
			active: false,
			process: null,
			output: this.#output,
			targetPath: this.#targetPath,
			systemAudioPath: this.#systemAudioPath,
			microphonePath: this.#microphonePath,
		};
		this.reset();
		this.#interrupted = interrupted;
		this.#lastSystemStopSharingPath =
			interrupted.targetPath && isSystemStopSharingInterruption(interrupted.output)
				? interrupted.targetPath
				: null;
		reportNativeCaptureInterrupted(interrupted.output, (info) => {
			for (const listener of this.#listeners) listener(info);
		});
	}

	/** Kills a helper left over from a capture that never became active. */
	#discardStaleProcess() {
		if (!this.#process || this.#active) return;
		try {
			this.#process.kill();
		} catch {
			// ignore stale helper cleanup failures
		}
		this.#process = null;
		this.#targetPath = null;
		this.#stopRequested = false;
	}
}

export const nativeCaptureSession = new NativeCaptureSession();
