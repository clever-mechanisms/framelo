/** How long the cursor telemetry has to stay unchanged before the auto zooms are suggested. */
const SUGGEST_DELAY_MS = 500;

/**
 * Auto zooms for a fresh recording (the `autoApplyFreshRecordingAutoZooms` preference): the
 * recording that waits for them, the one they were already suggested for, and the pending
 * suggestion, which waits until the cursor telemetry stops changing.
 */
export class FreshRecordingAutoZoom {
	/** The video URL of the fresh recording waiting for its auto zooms. */
	private awaitingPath: string | null = null;
	/** The video URL whose zooms were suggested (or added by hand) already. */
	private suggestedPath: string | null = null;
	/** The telemetry sample count the pending suggestion was scheduled for. */
	private scheduledTelemetryCount: number | null = null;
	private timeout: number | null = null;

	// The panel sees loaded keystrokes while the fresh-recording scheduler lives in its parent.
	private keyboardPath: string | null = null;
	private keyboardCount = 0;
	private readonly keyboardListeners = new Set<() => void>();

	setKeystrokeCount(path: string | null, count: number): void {
		if (path === this.keyboardPath && count === this.keyboardCount) return;
		this.keyboardPath = path;
		this.keyboardCount = count;
		for (const listener of this.keyboardListeners) listener();
	}
	keystrokeCountFor(path: string | null): number {
		return this.keyboardPath === path ? this.keyboardCount : 0;
	}
	subscribeKeystrokes = (listener: () => void) => {
		this.keyboardListeners.add(listener);
		return () => {
			this.keyboardListeners.delete(listener);
		};
	};

	/** Makes `path` the fresh recording that waits for auto zooms; null: none waits. */
	awaitRecording(path: string | null): void {
		if (this.awaitingPath !== path) {
			this.cancel();
			this.scheduledTelemetryCount = null;
		}
		this.awaitingPath = path;
	}

	/** True while `path` waits for auto zooms that were not suggested yet. */
	isAwaiting(path: string | null): boolean {
		return this.awaitingPath === path && this.suggestedPath !== path;
	}

	/** A zoom was suggested or added for `path`: a fresh recording stops waiting for its zooms. */
	markSuggested(path: string | null): void {
		if (path && this.awaitingPath === path) {
			this.suggestedPath = path;
			this.awaitingPath = null;
		}
	}

	/** Forgets the previous source's suggestion (a new source starts over). */
	resetSource(): void {
		this.cancel();
		this.scheduledTelemetryCount = null;
		this.suggestedPath = null;
	}

	/**
	 * Schedules the suggestion for `path` once its `telemetryCount` samples stay unchanged for
	 * a moment; `suggest` runs then, unless the recording stopped waiting meanwhile.
	 */
	schedule(path: string, telemetryCount: number, suggest: () => void): void {
		if (this.awaitingPath !== path) return;
		if (this.suggestedPath === path) {
			this.awaitingPath = null;
			return;
		}
		if (this.scheduledTelemetryCount === telemetryCount) return;
		this.cancel();
		this.scheduledTelemetryCount = telemetryCount;
		this.timeout = window.setTimeout(() => {
			this.timeout = null;
			if (this.isAwaiting(path)) suggest();
		}, SUGGEST_DELAY_MS);
	}

	/** Drops the pending suggestion, if any. */
	cancel(): void {
		if (this.timeout === null) return;
		this.scheduledTelemetryCount = null;
		window.clearTimeout(this.timeout);
		this.timeout = null;
	}
}
