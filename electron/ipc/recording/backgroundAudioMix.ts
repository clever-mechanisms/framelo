import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { BrowserWindow } from "electron";
import * as ipc from "../../ipcCore/typedIpc";
import { createAudioMixTempPath } from "./audioMixTempFiles";
import { mixNativeMacAudioIntoVideo } from "./macInlineAudio";
import { getCaptureMarkerPath, markCaptureAwaitingAudioMix } from "./unfinishedRecordings";

/**
 * The system + microphone mix of a macOS recording, run after Stop has returned.
 *
 * Stop hands the editor the native MP4 (system audio only) and both audio sidecars,
 * which the editor and the exporters already treat as authoritative. The mix that
 * makes the MP4 itself carry both sources then runs here:
 *
 * 1. `mixing`: ffmpeg writes and validates `<video>.mix-<uuid>.tmp` (one retry, like
 *    the synchronous Stop path's fallback did).
 * 2. `staged`: the mix is complete but not yet in place. It replaces the video only
 *    while no editor shows that recording: the media server reads the file again for
 *    every byte range, so swapping it under an open `<video>` (or the filmstrip and
 *    thumbnail decoders) would hand them bytes from a different layout. The editor
 *    keeps playing the unmixed MP4 + sidecars and the next open gets the mixed file.
 * 3. `published`: renamed over the video; the capture marker is removed last, so a
 *    crash at any earlier point leaves the marker. The job first flags that marker as
 *    awaiting only its mix, and the next launch then mixes the recording again in the
 *    background instead of offering it for crash recovery (register/unfinishedRecordings.ts).
 *
 * A mix that fails twice is `failed`: the video, its sidecars and the marker stay (as
 * after a failed synchronous Stop), the editor is told, and the next launch mixes
 * again. Readers that hand the file to the user wait for the mix (`waitForMix`)
 * or also try to publish it (`finish`); deleting a recording `discard`s its mix.
 */

/** Delays the start of every background mix (debug only, e.g. for a kill -9 during the mix). */
export const DEBUG_MIX_DELAY_ENV = "FRAMELO_DEBUG_MIX_DELAY_MS";
const MAX_DEBUG_MIX_DELAY_MS = 10 * 60 * 1000;
/**
 * Let the editor open and load the recording before ffmpeg competes with it for CPU and
 * disk. A reader that needs the mix (export, copy, reveal) starts it at once.
 */
const DEFAULT_MIX_START_DELAY_MS = 1500;
/** After the editor leaves a recording, wait this long before swapping its file. */
const DEFAULT_PUBLISH_GRACE_MS = 2000;

export function readDebugMixDelayMs(env: NodeJS.ProcessEnv = process.env): number {
	const raw = env[DEBUG_MIX_DELAY_ENV];
	if (!raw) return 0;
	const value = Number.parseInt(raw, 10);
	return Number.isFinite(value) && value > 0 ? Math.min(value, MAX_DEBUG_MIX_DELAY_MS) : 0;
}

export type AudioMixPlan = {
	videoPath: string;
	/** The system sidecar, or the video itself when its inline track stands in. */
	systemAudioPath: string;
	microphonePath: string;
};

export type AudioMixStatus = "mixing" | "staged" | "published" | "failed" | "discarded";

export type AudioMixStatusEvent = {
	videoPath: string;
	status: "published" | "failed";
	error?: string;
};

export type BackgroundAudioMixDeps = {
	/** Writes and validates the mix at `outputPath`, leaving the video untouched. */
	mix: (plan: AudioMixPlan, outputPath: string, signal: AbortSignal) => Promise<unknown>;
	/** Flags the capture marker: the video is finished, only its mix is pending. */
	markAwaitingMix: (videoPath: string) => Promise<void>;
	createTempPath: (videoPath: string) => string;
	debugDelayMs: () => number;
	/** Wait before mixing unless a reader asks for the mix first. */
	startDelayMs: number;
	/** True while an editor may be reading the recording's bytes. */
	isHeld: (videoPath: string) => boolean;
	notify: (event: AudioMixStatusEvent) => void;
	publishGraceMs: number;
};

type Job = {
	key: string;
	videoPath: string;
	status: AudioMixStatus;
	stagedPath: string | null;
	/** The file ffmpeg is writing right now, removed synchronously at quit. */
	writingPath: string | null;
	controller: AbortController;
	/** Settles (never rejects) once the job leaves `mixing`. */
	mixed: Promise<void>;
	resolveMixed: () => void;
	/** Ends the start delay early: a reader is waiting for the mix. */
	expedite: () => void;
	expedited: boolean;
	publishing: Promise<void> | null;
};

export type AudioMixReservation = {
	start: (plan: AudioMixPlan) => void;
	/** The stop failed before the mix could start: forget the reservation. */
	abandon: () => void;
};

function recordingKey(filePath: string) {
	const resolved = path.resolve(filePath);
	try {
		return fsSync.realpathSync(resolved);
	} catch {
		return resolved;
	}
}

export function isSameRecordingPath(a: string | null | undefined, b: string | null | undefined) {
	if (!a || !b) return false;
	return path.resolve(a) === path.resolve(b) || recordingKey(a) === recordingKey(b);
}

function sleep(ms: number, signal: AbortSignal, wake?: (resolve: () => void) => void) {
	return new Promise<void>((resolve, reject) => {
		if (signal.aborted) {
			reject(signal.reason);
			return;
		}
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal.reason);
		};
		signal.addEventListener("abort", onAbort, { once: true });
		wake?.(() => {
			clearTimeout(timer);
			signal.removeEventListener("abort", onAbort);
			resolve();
		});
	});
}

async function fileExists(filePath: string) {
	try {
		return (await fs.stat(filePath)).isFile();
	} catch {
		return false;
	}
}

type MixerContext = {
	deps: BackgroundAudioMixDeps;
	jobs: Map<string, Job>;
	/** Reports a status event; never throws. */
	notify: (event: AudioMixStatusEvent) => void;
};

function defaultMixDeps(): BackgroundAudioMixDeps {
	return {
		mix: (plan, outputPath, signal) =>
			mixNativeMacAudioIntoVideo(
				plan.videoPath,
				plan.systemAudioPath,
				plan.microphonePath,
				undefined,
				{ outputPath, publish: false, signal },
			),
		markAwaitingMix: markCaptureAwaitingAudioMix,
		createTempPath: createAudioMixTempPath,
		debugDelayMs: () => readDebugMixDelayMs(),
		startDelayMs: DEFAULT_MIX_START_DELAY_MS,
		isHeld: () => false,
		notify: (event) => {
			for (const window of BrowserWindow.getAllWindows()) {
				if (!window.isDestroyed())
					ipc.send(window.webContents, "recording-audio-mix-status", event);
			}
		},
		publishGraceMs: DEFAULT_PUBLISH_GRACE_MS,
	};
}

function findJob(jobs: Map<string, Job>, videoPath: string | null | undefined) {
	if (!videoPath) return null;
	const direct = jobs.get(recordingKey(videoPath));
	if (direct) return direct;
	for (const job of jobs.values()) {
		if (isSameRecordingPath(job.videoPath, videoPath)) return job;
	}
	return null;
}

function forgetJob(jobs: Map<string, Job>, job: Job) {
	if (jobs.get(job.key) === job) jobs.delete(job.key);
}

function createJob(key: string, videoPath: string): Job {
	let resolveMixed: () => void = () => undefined;
	const mixed = new Promise<void>((resolve) => {
		resolveMixed = resolve;
	});
	const job: Job = {
		key,
		videoPath,
		status: "mixing",
		stagedPath: null,
		writingPath: null,
		controller: new AbortController(),
		mixed,
		resolveMixed,
		expedited: false,
		expedite: () => {
			job.expedited = true;
		},
		publishing: null,
	};
	return job;
}

/** Renames the staged mix over the video, unless the recording is gone meanwhile. */
async function swapInStagedMix(ctx: MixerContext, job: Job, stagedPath: string) {
	try {
		if (!(await fileExists(job.videoPath))) {
			// The recording was deleted or moved away meanwhile: never resurrect it.
			job.status = "discarded";
			forgetJob(ctx.jobs, job);
			await fs.rm(stagedPath, { force: true });
			return;
		}
		// Same folder: the rename replaces the video atomically.
		await fs.rename(stagedPath, job.videoPath);
		job.stagedPath = null;
		job.status = "published";
		forgetJob(ctx.jobs, job);
		console.log("[mac-mux] Published the background audio mix:", job.videoPath);
		// The recording is finished only now; until here a crash leaves the marker.
		await fs.rm(getCaptureMarkerPath(job.videoPath), { force: true }).catch((error) => {
			console.warn("[mac-mux] Failed to remove the capture marker:", error);
		});
		ctx.notify({ videoPath: job.videoPath, status: "published" });
	} catch (error) {
		console.error("[mac-mux] Could not publish the background audio mix:", error);
		job.status = "failed";
		job.stagedPath = null;
		await fs.rm(stagedPath, { force: true }).catch(() => undefined);
		ctx.notify({ videoPath: job.videoPath, status: "failed", error: String(error) });
	} finally {
		job.publishing = null;
	}
}

async function publishJob(ctx: MixerContext, job: Job, options: { respectHold: boolean }) {
	if (job.publishing) return job.publishing;
	if (job.status !== "staged" || !job.stagedPath) return;
	if (options.respectHold && ctx.deps.isHeld(job.videoPath)) return;
	job.publishing = swapInStagedMix(ctx, job, job.stagedPath);
	return job.publishing;
}

async function runJob(ctx: MixerContext, job: Job, plan: AudioMixPlan) {
	try {
		await mixJob(ctx, job, plan);
	} finally {
		job.resolveMixed();
	}
	if (job.status === "staged") await publishJob(ctx, job, { respectHold: true });
}

/** The debug delay, then the start delay (cut short by `expedite`). */
async function waitBeforeMixing(deps: BackgroundAudioMixDeps, job: Job, signal: AbortSignal) {
	const delayMs = deps.debugDelayMs();
	if (delayMs > 0) {
		console.warn(`[mac-mux] ${DEBUG_MIX_DELAY_ENV}: delaying the audio mix by ${delayMs} ms`);
		await sleep(delayMs, signal);
	}
	if (deps.startDelayMs > 0 && !job.expedited) {
		await sleep(deps.startDelayMs, signal, (wake) => {
			job.expedite = wake;
		});
	}
}

/** Mixes into a temp file, with one retry; returns the last error (null when staged). */
async function mixWithRetry(
	deps: BackgroundAudioMixDeps,
	job: Job,
	plan: AudioMixPlan,
	signal: AbortSignal,
): Promise<unknown> {
	let lastError: unknown = null;
	// One retry, as the synchronous Stop path's fallback retried the mix.
	for (let attempt = 1; attempt <= 2 && job.status === "mixing"; attempt++) {
		signal.throwIfAborted();
		const outputPath = deps.createTempPath(job.videoPath);
		job.writingPath = outputPath;
		try {
			await deps.mix(plan, outputPath, signal);
			signal.throwIfAborted();
			job.stagedPath = outputPath;
			job.status = "staged";
		} catch (error) {
			await fs.rm(outputPath, { force: true }).catch(() => undefined);
			if (signal.aborted) throw error;
			lastError = error;
			console.warn(`[mac-mux] Background audio mix attempt ${attempt} failed:`, error);
		} finally {
			job.writingPath = null;
		}
	}
	return lastError;
}

async function mixJob(ctx: MixerContext, job: Job, plan: AudioMixPlan) {
	const { deps } = ctx;
	const { signal } = job.controller;
	let lastError: unknown = null;
	try {
		// Before any mixing: a crash from here on leaves a finished recording that
		// only needs its mix, which the next launch redoes without asking.
		await deps.markAwaitingMix(job.videoPath).catch((error) => {
			console.warn("[mac-mux] Could not flag the capture marker:", error);
		});
		await waitBeforeMixing(deps, job, signal);
		lastError = await mixWithRetry(deps, job, plan, signal);
	} catch (error) {
		// Aborted: discard() or quit decides what happens to the files.
		if (!signal.aborted) lastError = error;
	}
	if (job.status === "mixing" && !signal.aborted) {
		job.status = "failed";
		console.error(
			"[mac-mux] Background audio mix failed; the recording keeps its separate system and microphone tracks:",
			lastError,
		);
		ctx.notify({ videoPath: job.videoPath, status: "failed", error: String(lastError) });
	}
}

/** At quit: drop the file being written and put a staged mix in place, synchronously. */
function finishJobAtQuit(job: Job) {
	try {
		if (job.writingPath) fsSync.rmSync(job.writingPath, { force: true });
		if (job.status === "staged" && job.stagedPath && !job.publishing) {
			if (fsSync.existsSync(job.videoPath)) {
				fsSync.renameSync(job.stagedPath, job.videoPath);
				fsSync.rmSync(getCaptureMarkerPath(job.videoPath), { force: true });
				job.status = "published";
			} else {
				fsSync.rmSync(job.stagedPath, { force: true });
			}
			job.stagedPath = null;
		}
	} catch (error) {
		console.warn("[mac-mux] Could not finish the audio mix at quit:", error);
	}
}

export function createBackgroundAudioMixer(overrides: Partial<BackgroundAudioMixDeps> = {}) {
	const deps: BackgroundAudioMixDeps = { ...defaultMixDeps(), ...overrides };
	const jobs = new Map<string, Job>();
	const ctx: MixerContext = {
		deps,
		jobs,
		// A status event must never break the job (and leave readers waiting on it).
		notify: (event) => {
			try {
				deps.notify(event);
			} catch (error) {
				console.warn("[mac-mux] Could not report the audio mix status:", error);
			}
		},
	};
	let publishCheckTimer: ReturnType<typeof setTimeout> | null = null;

	return {
		/**
		 * Claims the recording before Stop returns, so it is never offered for crash
		 * recovery in this process while its mix is pending.
		 */
		reserve(videoPath: string): AudioMixReservation {
			const key = recordingKey(videoPath);
			const existing = jobs.get(key);
			if (existing) {
				console.warn("[mac-mux] Replacing a pending audio mix for", videoPath);
				existing.controller.abort();
			}
			const job = createJob(key, videoPath);
			jobs.set(key, job);
			let started = false;
			return {
				start: (plan) => {
					if (started || jobs.get(key) !== job) return;
					started = true;
					void runJob(ctx, job, plan);
				},
				abandon: () => {
					if (started) return;
					job.status = "discarded";
					forgetJob(jobs, job);
					job.resolveMixed();
				},
			};
		},

		/** Pending (mixing, staged or failed in this run): not offered for crash recovery. */
		isPending(videoPath: string) {
			return findJob(jobs, videoPath) !== null;
		},

		statusOf(videoPath: string): AudioMixStatus | null {
			return findJob(jobs, videoPath)?.status ?? null;
		},

		/** Resolves once the recording's mix is no longer running (instantly without one). */
		async waitForMix(videoPath: string | null | undefined): Promise<AudioMixStatus | null> {
			const job = findJob(jobs, videoPath);
			if (!job) return null;
			job.expedite();
			await job.mixed;
			return job.status;
		},

		/** waitForMix, then put the mix in place unless an editor still shows the recording. */
		async finish(videoPath: string | null | undefined): Promise<AudioMixStatus | null> {
			const job = findJob(jobs, videoPath);
			if (!job) return null;
			job.expedite();
			await job.mixed;
			await publishJob(ctx, job, { respectHold: true });
			return job.status;
		},

		/** The recording is being deleted: stop its mix and drop the staged file. */
		async discard(videoPath: string | null | undefined) {
			const job = findJob(jobs, videoPath);
			if (!job) return;
			job.controller.abort();
			await job.mixed;
			await job.publishing;
			job.status = "discarded";
			forgetJob(jobs, job);
			if (job.stagedPath) await fs.rm(job.stagedPath, { force: true });
			job.stagedPath = null;
		},

		/**
		 * The editor may have left a recording (it opened another one or closed). Swaps
		 * in every staged mix nobody holds, after a grace period for the editor's own
		 * media elements to let go of the old file.
		 */
		schedulePublishCheck() {
			if (publishCheckTimer) clearTimeout(publishCheckTimer);
			publishCheckTimer = setTimeout(() => {
				publishCheckTimer = null;
				for (const job of jobs.values()) {
					if (job.status === "staged") void publishJob(ctx, job, { respectHold: true });
				}
			}, deps.publishGraceMs);
			publishCheckTimer.unref?.();
		},

		/**
		 * App quit (every window is closed): staged mixes are put in place now, and
		 * synchronously, because the process exits right after. A mix still running is
		 * killed and its flagged marker stays, so the next launch mixes it again.
		 */
		shutdown() {
			if (publishCheckTimer) clearTimeout(publishCheckTimer);
			publishCheckTimer = null;
			for (const job of jobs.values()) {
				job.controller.abort();
				finishJobAtQuit(job);
				forgetJob(jobs, job);
			}
		},

		setHoldPredicate(isHeld: (videoPath: string) => boolean) {
			deps.isHeld = isHeld;
		},
	};
}

export type BackgroundAudioMixer = ReturnType<typeof createBackgroundAudioMixer>;

export const backgroundAudioMixer = createBackgroundAudioMixer();
