import { getKeystrokesPathForVideo } from "../../../src/lib/keystrokes";
import { getActivityPathForVideo } from "../cursor/dirtyRects";
import { findAudioMixTempPaths } from "./audioMixTempFiles";

export type StopResult = {
	success: boolean;
	path?: string;
	message?: string;
	error?: string;
};

type CrashableWebContents = {
	once(
		event: "render-process-gone",
		listener: (event: unknown, details: { reason: string }) => void,
	): unknown;
	once(event: "destroyed", listener: () => void): unknown;
	off(event: "destroyed", listener: () => void): unknown;
	off(
		event: "render-process-gone",
		listener: (event: unknown, details: { reason: string }) => void,
	): unknown;
};

export type HudCrashRecoveryDeps = {
	/** Resolves when no start-native-screen-recording call is still running. */
	startSettled: () => Promise<void>;
	/** True while a native screen recording runs and nobody asked it to stop. */
	isRecordingWithoutStopRequest: () => boolean;
	/** True after set-recording-state(true): the user sees a recording, not a countdown. */
	isUserRecording: () => boolean;
	stopRecording: () => Promise<StopResult>;
	/** Deletes a capture the user never started (warm start, countdown). */
	discardRecording: (path: string) => Promise<void>;
	/**
	 * A countdown capture the renderer stopped but may not have deleted yet. Resolves to
	 * null when there is none or its file is already gone.
	 */
	takeStoppedCountdownCapture: () => Promise<string | null>;
	setRecordingState: (recording: boolean) => void;
	reportRecovered: (result: StopResult, reason: string) => Promise<void>;
};

const watched = new WeakSet<object>();

/**
 * Stops a native recording when the renderer that controls it dies (issue #1139).
 *
 * The HUD renderer owns the Stop button. If it crashes mid-recording, the capture helper
 * keeps writing, and quitting kills the helper before the MP4 gets its moov atom. This finishes the recording the same way Stop does,
 * so the file stays playable and the app leaves the recording state.
 *
 * A capture that was only warm-started for the countdown is stopped and deleted instead,
 * as the renderer does when a countdown is cancelled.
 *
 * Each webContents is watched once, however many recordings it starts.
 */
export function stopRecordingWhenHudGoes(hud: CrashableWebContents, deps: HudCrashRecoveryDeps) {
	if (watched.has(hud)) {
		return;
	}
	watched.add(hud);
	const lost = (reason: string) => {
		hud.off("render-process-gone", onGone);
		hud.off("destroyed", onDestroyed);
		watched.delete(hud);
		void recover(deps, reason).catch((error) => {
			console.error("[hud-crash-recovery] Recovery failed:", error);
		});
	};
	const onGone = (_event: unknown, details: { reason: string }) => {
		if (details.reason === "clean-exit") {
			hud.once("render-process-gone", onGone);
			return;
		}
		lost(details.reason);
	};
	const onDestroyed = () => lost("destroyed");
	hud.once("render-process-gone", onGone);
	hud.once("destroyed", onDestroyed);
}

async function recover(deps: HudCrashRecoveryDeps, reason: string) {
	// A start still waiting for the helper would otherwise finish with no HUD to stop it.
	await deps.startSettled();
	if (!deps.isRecordingWithoutStopRequest()) {
		// A countdown the renderer stopped but hadn't deleted yet.
		const stoppedCountdown = await deps.takeStoppedCountdownCapture();
		if (stoppedCountdown) {
			await deps.discardRecording(stoppedCountdown);
		} else if (deps.isUserRecording()) {
			// A Stop already in progress still finishes in main, but the lost renderer
			// can no longer publish its final state or release the cursor samplers.
			deps.setRecordingState(false);
		}
		return;
	}
	const userRecording = deps.isUserRecording();
	console.error(
		`[hud-crash-recovery] HUD renderer gone (${reason}) during a ${
			userRecording ? "recording" : "countdown"
		}; stopping it`,
	);

	let result: StopResult;
	try {
		result = await deps.stopRecording();
	} catch (error) {
		result = { success: false, error: String(error) };
	}

	if (!userRecording) {
		if (result.success && result.path) {
			await deps.discardRecording(result.path);
		} else if (!result.success) {
			console.error("[hud-crash-recovery] Could not stop the countdown capture:", result);
		}
		return;
	}
	deps.setRecordingState(false);
	await deps.reportRecovered(result, reason);
}

/** What main knows about the native capture, read at the moment recovery needs it. */
export type NativeCaptureState = {
	/** nativeScreenRecordingActive */
	nativeActive: boolean;
	/** Set by the stop. */
	nativeStopRequested: boolean;
	userRecording: boolean;
};

/**
 * Builds the recovery steps from main's capture state and handlers, so they are testable
 * without Electron.
 */
export function createHudCrashRecoveryDeps(io: {
	captureState: () => NativeCaptureState;
	startSettled: () => Promise<void>;
	stopNativeScreenRecording: () => Promise<StopResult>;
	/** Video path of the last renderer stop that ended a countdown, until the next start. */
	stoppedCountdownPath: () => string | null;
	clearStoppedCountdownPath: () => void;
	fileExists: (filePath: string) => Promise<boolean>;
	deleteFile: (filePath: string) => Promise<void>;
	/** Stops the capture's background audio mix before its files are deleted. */
	discardAudioMix?: (videoPath: string) => Promise<void>;
	telemetryPathFor: (videoPath: string) => string;
	/** The capture diagnostics file written next to the video. */
	diagnosticsPathFor: (videoPath: string) => string;
	setRecordingState: (recording: boolean) => void;
	reportRecovered: (result: StopResult, reason: string) => Promise<void>;
}): HudCrashRecoveryDeps {
	return {
		startSettled: io.startSettled,
		isRecordingWithoutStopRequest: () => {
			const state = io.captureState();
			return state.nativeActive && !state.nativeStopRequested;
		},
		isUserRecording: () => io.captureState().userRecording,
		stopRecording: io.stopNativeScreenRecording,
		discardRecording: async (videoPath) => {
			await io.discardAudioMix?.(videoPath);
			for (const filePath of [
				videoPath,
				io.telemetryPathFor(videoPath),
				getActivityPathForVideo(videoPath),
				io.diagnosticsPathFor(videoPath),
				getKeystrokesPathForVideo(videoPath),
				...(await nativeCaptureLeftoverPaths(videoPath)),
			]) {
				await io.deleteFile(filePath);
			}
		},
		takeStoppedCountdownCapture: async () => {
			const stopped = io.stoppedCountdownPath();
			io.clearStoppedCountdownPath();
			return stopped && (await io.fileExists(stopped)) ? stopped : null;
		},
		setRecordingState: io.setRecordingState,
		reportRecovered: io.reportRecovered,
	};
}

/**
 * Tracks start calls that are still running. `settled` waits for every one of them,
 * including starts that overlap, not only the latest.
 */
export function createStartTracker() {
	let inFlight: Promise<unknown> = Promise.resolve();
	return {
		track:
			<A extends unknown[], R>(start: (...args: A) => Promise<R>) =>
			(...args: A): Promise<R> => {
				const started = start(...args);
				inFlight = Promise.allSettled([inFlight, started]);
				return started;
			},
		settled: () => inFlight.then(() => undefined),
	};
}

/**
 * The files a native capture writes next to `recording-<ts>.mp4`: audio (`.system.m4a`,
 * `.mic.m4a`, and the browser microphone fallback's `.mic.wav` with its `.json` metadata) and
 * a natively recorded webcam (`-webcam.mp4`). Only names derived from the video's own
 * base name, so nothing else can match; files that don't exist are skipped by the caller.
 */
export function nativeCaptureSidecarPaths(videoPath: string): string[] {
	const base = videoPath.replace(/\.mp4$/i, "");
	if (base === videoPath) {
		return [];
	}
	return [
		".system.m4a",
		".mic.m4a",
		".mic.wav",
		".mic.wav.json",
		"-webcam.mp4",
		".framelo-session.json",
		".framelo-capture.json",
	].map((suffix) => `${base}${suffix}`);
}

/**
 * {@link nativeCaptureSidecarPaths} plus the audio-mix staging files left next to the
 * video (`<video>.mix-<uuid>.tmp`), whose names are random and so must be listed.
 */
export async function nativeCaptureLeftoverPaths(videoPath: string): Promise<string[]> {
	const sidecars = nativeCaptureSidecarPaths(videoPath);
	return sidecars.length > 0 ? [...sidecars, ...(await findAudioMixTempPaths(videoPath))] : [];
}
