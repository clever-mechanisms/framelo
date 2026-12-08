import { spawn } from "node:child_process";
import {
	ipcState,
	setCurrentCursorVisualType,
	setNativeCursorMonitorOutputBuffer,
	setNativeCursorMonitorProcess,
} from "../../ipcCore/state";
import type { CursorVisualType } from "../../ipcCore/types";
import { ensureNativeCursorMonitorBinary } from "../paths/binaries";
import { cursorCaptureSession } from "./captureSession";
import {
	recordCursorMouseDown,
	recordCursorMouseUp,
	recordKeyboardTransition,
} from "./interaction";
import { isKeystrokeCaptureEnabled, parseMacKeyLine } from "./keystrokes";

const CURSOR_VISUAL_TYPES = new Set<string>([
	"arrow",
	"text",
	"pointer",
	"crosshair",
	"open-hand",
	"closed-hand",
	"resize-ew",
	"resize-ns",
	"not-allowed",
]);

/** Handles an `INTERACTION:mousedown[:button]` / `INTERACTION:mouseup` line. */
function handleInteractionLine(line: string): boolean {
	const interactionMatch = /^INTERACTION:(mousedown|mouseup)(?::([123]))?$/.exec(line);
	if (!interactionMatch) return false;

	if (interactionMatch[1] === "mouseup") {
		recordCursorMouseUp();
	} else {
		const button = Number(interactionMatch[2]);
		recordCursorMouseDown(button === 2 || button === 3 ? button : 1);
	}
	return true;
}

/** Handles a `KEY:...` line. */
function handleKeyLine(line: string): boolean {
	const keyTransitions = parseMacKeyLine(line);
	if (!keyTransitions) return false;

	for (const transition of keyTransitions) {
		recordKeyboardTransition(transition);
	}
	return true;
}

/** Handles a `STATE:<cursor type>` line, ignoring unknown cursor types. */
function handleCursorStateLine(line: string) {
	const match = /^STATE:(.+)$/.exec(line);
	if (!match) return;
	const next = match[1].trim();
	if (CURSOR_VISUAL_TYPES.has(next) && ipcState.currentCursorVisualType !== next) {
		setCurrentCursorVisualType(next as CursorVisualType);
	}
}

function handleCursorMonitorStdout(chunk: Buffer) {
	setNativeCursorMonitorOutputBuffer(ipcState.nativeCursorMonitorOutputBuffer + chunk.toString());
	const lines = ipcState.nativeCursorMonitorOutputBuffer.split(/\r?\n/);
	setNativeCursorMonitorOutputBuffer(lines.pop() ?? "");

	for (const line of lines) {
		if (handleInteractionLine(line) || handleKeyLine(line)) continue;
		handleCursorStateLine(line);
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

		if (spawned.stdout) spawned.stdout.on("data", handleCursorMonitorStdout);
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
