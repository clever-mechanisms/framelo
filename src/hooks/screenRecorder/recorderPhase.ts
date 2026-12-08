/**
 * Where the recorder bar is in a take:
 *
 *   idle → preparing → countdown → preparing → recording → stopping → idle
 *
 * `preparing` and `countdown` exist only while a start is in flight (source, permissions,
 * capture helper launch, sidecars). A start stays in flight until it settled, which can be
 * just after its take began recording, or after an interruption ended it: `startInFlight`
 * covers that whole span, and the bar counts as starting for all of it.
 */
type RecorderPhase = "idle" | "preparing" | "countdown" | "recording" | "stopping";

export type RecorderStatus = { readonly phase: RecorderPhase; readonly startInFlight: boolean };

export type RecorderEvent =
	| "startBegan"
	| "countdownShown"
	| "countdownEnded"
	| "recordingStarted"
	| "recordingEnded"
	| "finalizingStarted"
	| "finalizingEnded"
	| "startSettled";

export const IDLE_RECORDER_STATUS: RecorderStatus = { phase: "idle", startInFlight: false };

/** The phase each event leads to, from each phase; an event a phase does not list is ignored. */
const PHASE_TRANSITIONS: {
	readonly [From in RecorderPhase]: Partial<Record<RecorderEvent, RecorderPhase>>;
} = {
	idle: {
		startBegan: "preparing",
		recordingStarted: "recording",
		finalizingStarted: "stopping",
	},
	preparing: {
		countdownShown: "countdown",
		recordingStarted: "recording",
		finalizingStarted: "stopping",
		startSettled: "idle",
	},
	countdown: {
		countdownEnded: "preparing",
		recordingStarted: "recording",
		finalizingStarted: "stopping",
		startSettled: "idle",
	},
	recording: { recordingEnded: "idle", finalizingStarted: "stopping" },
	stopping: { finalizingEnded: "idle" },
};

/** Whether an event marks the start flow's own begin or end, rather than the take's phase. */
function startInFlightAfter(status: RecorderStatus, event: RecorderEvent) {
	if (event === "startBegan") return true;
	if (event === "startSettled") return false;
	return status.startInFlight;
}

/** The status after `event`. One start at a time: a second one is ignored. */
export function nextRecorderStatus(status: RecorderStatus, event: RecorderEvent): RecorderStatus {
	if (event === "startBegan" && status.startInFlight) {
		return status;
	}
	const phase = PHASE_TRANSITIONS[status.phase][event] ?? status.phase;
	const startInFlight = startInFlightAfter(status, event);
	if (phase === status.phase && startInFlight === status.startInFlight) return status;
	return { phase, startInFlight };
}

/** The recorder bar's flags, as the HUD and the global shortcuts read them. */
export function recorderFlags(status: RecorderStatus) {
	return {
		recording: status.phase === "recording",
		starting: status.startInFlight,
		countdownActive: status.phase === "countdown",
		finalizing: status.phase === "stopping",
	};
}
