import { MAX_CURSOR_SAMPLES } from "../../ipcCore/constants";
import type { WindowBounds } from "../../ipcCore/types";

import type { AppSwitch, CaptureEvents, CapturePoint, ScrollEvent } from "./semanticTelemetry";

function freshEvents(): CaptureEvents {
	return { scrollEvents: [], appSwitches: [] };
}

function snapshot<T>(pending: T[], active: T[]) {
	return [...new Set([...pending, ...active])];
}

type LeftClick = { timeMs: number; cx: number; cy: number };

/**
 * The cursor telemetry of the recording in progress: whether it runs, its clock (paused
 * spans excluded), its samples, the recorded window's bounds and the samplers' timers.
 */
class CursorCaptureSession {
	#active = false;
	#startTimeMs = 0;
	#accumulatedPausedMs = 0;
	#pauseStartedAtMs: number | null = null;
	#events = freshEvents();
	#pendingEvents = freshEvents();
	#segmentStartMs = 0;
	#samples: CapturePoint[] = [];
	#pendingSamples: CapturePoint[] = [];
	#samplingTimer: NodeJS.Timeout | null = null;
	#lastLeftClick: LeftClick | null = null;
	#windowBounds: WindowBounds | null = null;
	#windowBoundsTimer: NodeJS.Timeout | null = null;

	/** set-recording-state(true) started a capture and nothing has ended it since. */
	get active() {
		return this.#active;
	}
	get startTimeMs() {
		return this.#startTimeMs;
	}
	get paused() {
		return this.#pauseStartedAtMs !== null;
	}
	/** The samples of the capture in progress. */
	get samples(): readonly CapturePoint[] {
		return this.#samples;
	}
	/** Samples of a stopped capture, kept until its video is saved. */
	get pendingSamples(): readonly CapturePoint[] {
		return this.#pendingSamples;
	}
	/** The recorded window's bounds, which cursor positions are normalized to. */
	get windowBounds() {
		return this.#windowBounds;
	}
	get windowBoundsPolling() {
		return this.#windowBoundsTimer !== null;
	}

	/** Starts a capture on a clock that began at `epochMs`, with no samples yet. */
	begin(epochMs: number) {
		this.#active = true;
		this.clearSamples();
		this.clearPendingSamples();
		this.#startTimeMs = epochMs;
		this.resetClock();
		this.#lastLeftClick = null;
	}

	/** Stops recording samples and the sampler that takes them. */
	end() {
		this.#active = false;
		this.stopSampling();
	}

	resetClock() {
		this.#segmentStartMs = this.#startTimeMs;
		this.#accumulatedPausedMs = 0;
		this.#pauseStartedAtMs = null;
	}

	pause(pausedAtMs: number) {
		if (this.#pauseStartedAtMs === null) this.#pauseStartedAtMs = pausedAtMs;
	}

	resume(resumedAtMs: number) {
		if (this.#pauseStartedAtMs === null) return;
		this.#segmentStartMs = resumedAtMs;
		this.#accumulatedPausedMs += Math.max(0, resumedAtMs - this.#pauseStartedAtMs);
		this.#pauseStartedAtMs = null;
	}

	/** Time on the capture clock: since its start, without paused spans. */
	elapsedMs(nowMs = Date.now()) {
		if (!Number.isFinite(this.#startTimeMs) || this.#startTimeMs <= 0) {
			return 0;
		}

		const safeNowMs = Math.max(this.#startTimeMs, nowMs);
		const activePauseDurationMs =
			this.#pauseStartedAtMs === null ? 0 : Math.max(0, safeNowMs - this.#pauseStartedAtMs);

		return Math.max(
			0,
			safeNowMs -
				this.#startTimeMs -
				Math.max(0, this.#accumulatedPausedMs) -
				activePauseDurationMs,
		);
	}

	/** A delayed native event can arrive after a pause/resume or a new recording. */
	eventTime(timestampMs = Date.now()) {
		if (!this.active || this.paused || timestampMs < this.#segmentStartMs) return null;
		return this.elapsedMs(timestampMs);
	}

	addScroll(event: ScrollEvent) {
		this.#events.scrollEvents.push(event);
	}

	addAppSwitch(event: AppSwitch) {
		this.#events.appSwitches.push(event);
	}

	get pendingEvents() {
		return this.#pendingEvents;
	}

	/** Adds a sample, dropping the oldest beyond MAX_CURSOR_SAMPLES. */
	push(sample: CapturePoint) {
		this.#samples.push(sample);
		if (this.#samples.length > MAX_CURSOR_SAMPLES) {
			this.#samples.shift();
		}
	}

	/** Drops the samples taken after `timeMs` (they fall in a paused span). */
	keepSamplesUntil(timeMs: number) {
		this.#events.scrollEvents = this.#events.scrollEvents.filter(
			(event) => event.timeMs <= timeMs,
		);
		this.#events.appSwitches = this.#events.appSwitches.filter(
			(event) => event.timeMs <= timeMs,
		);
		this.#samples = this.#samples.filter((sample) => sample.timeMs <= timeMs);
	}

	clearSamples() {
		this.#events = freshEvents();
		this.#samples = [];
	}

	/** Adds the samples taken since the last snapshot to the ones kept for persistence. */
	snapshotSamples() {
		this.#pendingEvents.scrollEvents = snapshot(
			this.#pendingEvents.scrollEvents,
			this.#events.scrollEvents,
		);
		this.#pendingEvents.appSwitches = snapshot(
			this.#pendingEvents.appSwitches,
			this.#events.appSwitches,
		);
		this.#pendingSamples = snapshot(this.#pendingSamples, this.#samples);
	}

	clearPendingSamples() {
		this.#pendingEvents = freshEvents();
		this.#pendingSamples = [];
	}

	/** Remembers the latest left click and returns the one before it. */
	swapLastLeftClick(click: LeftClick) {
		const last = this.#lastLeftClick;
		this.#lastLeftClick = click;
		return last;
	}

	scheduleSampling(timer: NodeJS.Timeout) {
		this.#samplingTimer = timer;
	}

	stopSampling() {
		if (this.#samplingTimer) {
			clearTimeout(this.#samplingTimer);
			this.#samplingTimer = null;
		}
	}

	setWindowBounds(bounds: WindowBounds | null) {
		this.#windowBounds = bounds;
	}

	pollWindowBounds(timer: NodeJS.Timeout) {
		this.#windowBoundsTimer = timer;
	}

	stopPollingWindowBounds() {
		if (this.#windowBoundsTimer) {
			clearInterval(this.#windowBoundsTimer);
			this.#windowBoundsTimer = null;
		}
	}
}

export const cursorCaptureSession = new CursorCaptureSession();
