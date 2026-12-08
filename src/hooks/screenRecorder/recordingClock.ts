import { getEffectiveRecordingDurationMs } from "@/lib/mediaTiming";

/** The take's user-facing clock: wall time since the start, minus paused time. */
export class RecordingClock {
	private startTime = 0;
	private accumulatedPausedDurationMs = 0;
	private pauseStartedAtMs: number | null = null;

	reset(startedAt: number) {
		this.startTime = startedAt;
		this.accumulatedPausedDurationMs = 0;
		this.pauseStartedAtMs = null;
	}

	markPaused(pausedAt: number) {
		this.pauseStartedAtMs ??= pausedAt;
	}

	markResumed(resumedAt: number) {
		if (this.pauseStartedAtMs === null) {
			return;
		}

		const pauseStart = this.pauseStartedAtMs;
		const pauseDurationMs = Math.max(0, resumedAt - pauseStart);
		this.accumulatedPausedDurationMs += pauseDurationMs;
		this.pauseStartedAtMs = null;
	}

	durationMs(endedAt: number) {
		return getEffectiveRecordingDurationMs({
			startTimeMs: this.startTime,
			endTimeMs: endedAt,
			accumulatedPausedDurationMs: this.accumulatedPausedDurationMs,
			pauseStartedAtMs: this.pauseStartedAtMs,
		});
	}
}
