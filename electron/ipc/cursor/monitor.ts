import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import {
	ipcState,
	setCurrentCursorVisualType,
	setNativeCursorMonitorOutputBuffer,
	setNativeCursorMonitorProcess,
} from "../../ipcCore/state";
import { ensureNativeCursorMonitorBinary } from "../paths/binaries";
import { cursorCaptureSession } from "./captureSession";
import {
	recordActivityLine,
	recordCursorMouseDown,
	recordCursorMouseUp,
	recordKeyboardTransition,
} from "./interaction";
import { isKeystrokeCaptureEnabled, parseMacKeyLine } from "./keystrokes";

import { isCursorVisualType, numericFields } from "./semanticTelemetry";

let clockOffset: number | undefined;

function toEpoch(monotonicMs: number) {
	clockOffset ??= Date.now() - monotonicMs;
	return clockOffset + monotonicMs;
}

function handleClockSync(line: string) {
	const sync = numericFields(line.slice("CLOCK_SYNC:".length), 2);
	if (sync) clockOffset = sync[0] - sync[1];
}

function handleInteractionLine(line: string) {
	const match = /^INTERACTION:(mousedown|mouseup)(?::([123])(?::(.+))?)?$/.exec(line);
	if (!match) return;
	const button = match[2] === "2" ? 2 : match[2] === "3" ? 3 : 1;
	if (!match[3]) {
		if (match[1] === "mouseup") recordCursorMouseUp();
		else recordCursorMouseDown(button);
		return;
	}
	const values = numericFields(match[3], 3);
	if (!values) return;
	const [x, y, time] = values;
	const stamp = { screenPoint: { x, y }, timestampMs: toEpoch(time) };
	if (match[1] === "mouseup") recordCursorMouseUp(stamp);
	else recordCursorMouseDown(button, stamp);
}

/** Handles a `KEY:...` line. */
function handleKeyLine(line: string) {
	const keyTransitions = parseMacKeyLine(line);
	if (!keyTransitions) return;

	for (const transition of keyTransitions) {
		recordKeyboardTransition(transition);
	}
}

/** Handles a `STATE:<cursor type>` line, ignoring unknown cursor types. */
function handleCursorStateLine(line: string) {
	const match = /^STATE:(.+)$/.exec(line);
	if (!match) return;
	const next = match[1].trim();
	if (isCursorVisualType(next) && ipcState.currentCursorVisualType !== next) {
		setCurrentCursorVisualType(next);
	}
}

function handleCursorMonitorStdout(chunk: string) {
	setNativeCursorMonitorOutputBuffer(ipcState.nativeCursorMonitorOutputBuffer + chunk);
	const lines = ipcState.nativeCursorMonitorOutputBuffer.split(/\r?\n/);
	setNativeCursorMonitorOutputBuffer(lines.pop() ?? "");

	for (const line of lines) {
		if (line.startsWith("INTERACTION:")) handleInteractionLine(line);
		else if (line.startsWith("CLOCK_SYNC:")) handleClockSync(line);
		else if (line.startsWith("STATE:")) handleCursorStateLine(line);
		else if (line.startsWith("KEY:")) handleKeyLine(line);
		else recordActivityLine(line, toEpoch);
	}
}

// Bumped on every stop so a start that is still resolving its helper binary
// cannot spawn a monitor after the recording that requested it has ended.
let nativeCursorMonitorGeneration = 0;
const CURSOR_MONITOR_RESPAWN_DELAYS_MS = [500, 1000, 2000, 4000, 8000];
const CURSOR_MONITOR_HEALTHY_UPTIME_MS = 10_000;
let respawnAttempts = 0;
let respawnTimer: ReturnType<typeof setTimeout> | null = null;

export function stopNativeCursorMonitor() {
	clockOffset = undefined;
	nativeCursorMonitorGeneration += 1;
	if (respawnTimer !== null) {
		clearTimeout(respawnTimer);
		respawnTimer = null;
	}
	setCurrentCursorVisualType("arrow");

	if (!ipcState.nativeCursorMonitorProcess) {
		return;
	}

	try {
		ipcState.nativeCursorMonitorProcess.stdin.write("stop\n");
	} catch {
		// ignore stop signal issues
	}
	try {
		ipcState.nativeCursorMonitorProcess.kill();
	} catch {
		// ignore kill issues
	}

	setNativeCursorMonitorProcess(null);
	setNativeCursorMonitorOutputBuffer("");
}

function scheduleCursorMonitorRespawn(generation: number, spawnedAtMs: number) {
	if (
		generation !== nativeCursorMonitorGeneration ||
		!cursorCaptureSession.active ||
		respawnTimer !== null ||
		ipcState.nativeCursorMonitorProcess !== null
	) {
		return;
	}
	if (Date.now() - spawnedAtMs >= CURSOR_MONITOR_HEALTHY_UPTIME_MS) {
		respawnAttempts = 0;
	}
	if (respawnAttempts >= CURSOR_MONITOR_RESPAWN_DELAYS_MS.length) {
		console.warn(
			"Cursor monitor helper keeps crashing; not respawning until the next recording.",
		);
		return;
	}
	const delayMs = CURSOR_MONITOR_RESPAWN_DELAYS_MS[respawnAttempts];
	respawnAttempts += 1;
	respawnTimer = setTimeout(() => {
		respawnTimer = null;
		if (generation === nativeCursorMonitorGeneration && cursorCaptureSession.active) {
			void startNativeCursorMonitor(false);
		}
	}, delayMs);
}

// Automatic retries retain the backoff ladder; a new recording resets it.
export async function startNativeCursorMonitor(resetRespawnLadder = true) {
	stopNativeCursorMonitor();
	if (resetRespawnLadder) {
		respawnAttempts = 0;
	}
	const generation = nativeCursorMonitorGeneration;
	const isStale = () =>
		generation !== nativeCursorMonitorGeneration || !cursorCaptureSession.active;

	try {
		const helperPath = await ensureNativeCursorMonitorBinary();

		if (isStale()) {
			return;
		}

		setNativeCursorMonitorOutputBuffer("");
		setCurrentCursorVisualType("arrow");

		let proc: ReturnType<typeof spawn> | null;
		try {
			// The helper only taps the keyboard when asked (opt-in keystroke recording).
			const helperArgs = isKeystrokeCaptureEnabled() ? ["--keyboard"] : [];
			proc = spawn(helperPath, helperArgs, {
				stdio: ["pipe", "pipe", "pipe"],
			});
		} catch (spawnError) {
			console.warn("Failed to spawn cursor monitor:", spawnError);
			setNativeCursorMonitorProcess(null);
			setCurrentCursorVisualType("arrow");
			return;
		}

		setNativeCursorMonitorProcess(proc as Parameters<typeof setNativeCursorMonitorProcess>[0]);
		const spawnedAtMs = Date.now();
		const spawned = proc;
		if (!spawned) {
			setNativeCursorMonitorProcess(null);
			setCurrentCursorVisualType("arrow");
			return;
		}

		spawned.once("error", (error) => {
			console.warn("Native cursor monitor process error:", error);
			if (ipcState.nativeCursorMonitorProcess === spawned) {
				setNativeCursorMonitorProcess(null);
				setNativeCursorMonitorOutputBuffer("");
				setCurrentCursorVisualType("arrow");
			}
		});

		const decoder = new StringDecoder("utf8");
		spawned.stdout?.on("data", (chunk: Buffer) => {
			if (ipcState.nativeCursorMonitorProcess === spawned) {
				handleCursorMonitorStdout(decoder.write(chunk));
			}
		});
		if (spawned.stderr) {
			spawned.stderr.on("data", () => {
				// Drain stderr so helper logging cannot block the process.
			});
		}

		spawned.once("close", () => {
			if (ipcState.nativeCursorMonitorProcess === spawned) {
				setNativeCursorMonitorProcess(null);
				setNativeCursorMonitorOutputBuffer("");
				setCurrentCursorVisualType("arrow");
			}
			scheduleCursorMonitorRespawn(generation, spawnedAtMs);
		});
	} catch (error) {
		if (isStale()) {
			return;
		}
		console.warn("Failed to start native cursor monitor:", error);
		setNativeCursorMonitorProcess(null);
		setNativeCursorMonitorOutputBuffer("");
		setCurrentCursorVisualType("arrow");
	}
}
