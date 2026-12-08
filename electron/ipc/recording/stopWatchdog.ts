import fs from "node:fs/promises";

/** Stopping is only abandoned after this long without output or file growth. */
const NATIVE_CAPTURE_STOP_IDLE_TIMEOUT_MS = 60_000;
const NATIVE_CAPTURE_STOP_KILL_GRACE_MS = 5_000;
const NATIVE_CAPTURE_STOP_PROGRESS_POLL_MS = 2_000;

type ReadableLike = {
	on(event: "data", listener: (chunk: Buffer) => void): unknown;
	off(event: "data", listener: (chunk: Buffer) => void): unknown;
};

export type StoppingProcess = {
	stdout?: ReadableLike | null;
	stderr?: ReadableLike | null;
	kill(signal?: NodeJS.Signals): boolean;
};

export type StopWatchdogOptions = {
	label: string;
	idleTimeoutMs?: number;
	killGraceMs?: number;
	progressPollMs?: number;
	/** Files the process is still writing; any size change counts as progress. */
	progressPaths?: Array<string | null | undefined>;
	getFileSize?: (filePath: string) => Promise<number | null>;
};

export type StopWatchdog = {
	readonly timedOut: boolean;
	dispose(): void;
};

async function getFileSize(filePath: string) {
	try {
		return (await fs.stat(filePath)).size;
	} catch {
		return null;
	}
}

/**
 * Watches a helper that was asked to stop. Long finalizations stay alive while the
 * helper keeps logging or growing its outputs (for example while queued audio drains).
 * Once it has been idle for `idleTimeoutMs`, it gets SIGTERM, then SIGKILL after a grace
 * period. If it still has not closed after another grace period, `onGiveUp` runs so the
 * caller can fall back to recovery instead of waiting forever.
 */
export function watchStoppingProcess(
	proc: StoppingProcess,
	options: StopWatchdogOptions,
	onGiveUp: (error: Error) => void,
): StopWatchdog {
	const idleTimeoutMs = options.idleTimeoutMs ?? NATIVE_CAPTURE_STOP_IDLE_TIMEOUT_MS;
	const killGraceMs = options.killGraceMs ?? NATIVE_CAPTURE_STOP_KILL_GRACE_MS;
	const progressPollMs = options.progressPollMs ?? NATIVE_CAPTURE_STOP_PROGRESS_POLL_MS;
	const readFileSize = options.getFileSize ?? getFileSize;
	const progressPaths = [
		...new Set(
			(options.progressPaths ?? []).filter(
				(filePath): filePath is string => typeof filePath === "string" && filePath !== "",
			),
		),
	];
	const lastSizes = new Map<string, number | null>();

	let disposed = false;
	let timedOut = false;
	let pollInFlight = false;
	let lastProgressAtMs = Date.now();
	let escalationTimer: NodeJS.Timeout | null = null;

	const markProgress = () => {
		lastProgressAtMs = Date.now();
	};

	const sendSignal = (signal: NodeJS.Signals) => {
		try {
			proc.kill(signal);
		} catch {
			// The process may already be gone.
		}
	};

	const escalate = () => {
		timedOut = true;
		clearInterval(pollTimer);
		console.warn(
			`[stop-watchdog] ${options.label} made no progress for ${idleTimeoutMs}ms while stopping; sending SIGTERM`,
		);
		sendSignal("SIGTERM");
		escalationTimer = setTimeout(() => {
			if (disposed) return;
			console.warn(`[stop-watchdog] ${options.label} ignored SIGTERM; sending SIGKILL`);
			sendSignal("SIGKILL");
			escalationTimer = setTimeout(() => {
				if (disposed) return;
				dispose();
				onGiveUp(
					new Error(`${options.label} did not exit after being killed while stopping`),
				);
			}, killGraceMs);
		}, killGraceMs);
	};

	const poll = async () => {
		if (pollInFlight || disposed || timedOut) return;
		pollInFlight = true;
		try {
			for (const filePath of progressPaths) {
				const size = await readFileSize(filePath);
				if (lastSizes.has(filePath) && lastSizes.get(filePath) !== size) {
					markProgress();
				}
				lastSizes.set(filePath, size);
			}
		} finally {
			pollInFlight = false;
		}

		if (!disposed && !timedOut && Date.now() - lastProgressAtMs >= idleTimeoutMs) {
			escalate();
		}
	};

	const pollTimer = setInterval(() => {
		void poll();
	}, progressPollMs);
	void poll();

	proc.stdout?.on("data", markProgress);
	proc.stderr?.on("data", markProgress);

	function dispose() {
		if (disposed) return;
		disposed = true;
		clearInterval(pollTimer);
		if (escalationTimer) clearTimeout(escalationTimer);
		proc.stdout?.off("data", markProgress);
		proc.stderr?.off("data", markProgress);
	}

	return {
		get timedOut() {
			return timedOut;
		},
		dispose,
	};
}
