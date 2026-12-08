// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src-tauri/src/recording.rs
// (after a studio recording, PostStudioRecordingBehaviour picks the editor or the recordings
// overlay) and apps/desktop/src/routes/recordings-overlay.tsx (Close, Edit, Open, Copy actions).
import fs from "node:fs/promises";
import path from "node:path";
import { clipboard, shell } from "electron";
import {
	AFTER_RECORDING_SETTING,
	type AfterRecordingCardAction,
	type AfterRecordingCardActionResult,
	type AfterRecordingCardError,
	type AfterRecordingCardPayload,
	isAfterRecordingCardAction,
	parseAfterRecordingBehaviour,
} from "../../../src/lib/afterRecording";
import { readAppSetting } from "../../appSettingsStore";
import { getHudOverlayWindow } from "../../hudOverlayState";
import {
	ipcState,
	setCurrentProjectPath,
	setCurrentRecordingSession,
	setCurrentVideoPath,
} from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import type { RecordingSessionData } from "../../ipcCore/types";
import { getRecordingsDir, normalizeVideoSourcePath } from "../../ipcCore/utils";
import { buildMediaUrl } from "../../mediaProtocol";
import {
	closeAfterRecordingCardWindow,
	getAfterRecordingCardWindow,
	showAfterRecordingCardWindow,
} from "../../windows";
import { copyFileToClipboard } from "../export/fileClipboard";
import { rememberApprovedLocalReadPath } from "../project/manager";
import { backgroundAudioMixer } from "./backgroundAudioMix";
import { emitRecordingLibraryChanged } from "./events";
import { selectRecordingBundleFiles } from "./recordingFiles";

type CardState = {
	payload: AfterRecordingCardPayload;
	session: RecordingSessionData;
	/**
	 * Settles once the recorder has finished the recording's background work (webcam file,
	 * microphone sidecar), so Copy, Open and Delete act on the final files.
	 */
	ready: Promise<void>;
	markReady: () => void;
};

let card: CardState | null = null;
let nextCardId = 1;

/** Upper bound on waiting for the recorder's background work (it normally takes seconds). */
const AFTER_RECORDING_READY_TIMEOUT_MS = 60_000;

/** Resolves when the recorder bar reports the background work done or goes away. */
function createReadyGate() {
	let markReady: () => void = () => undefined;
	const ready = new Promise<void>((resolve) => {
		markReady = resolve;
	});
	const hud = getHudOverlayWindow();
	if (hud) {
		const onClosed = () => markReady();
		hud.once("closed", onClosed);
		void ready.then(() => {
			if (!hud.isDestroyed()) hud.removeListener("closed", onClosed);
		});
	} else {
		markReady();
	}
	return { ready, markReady };
}

async function waitUntilReady(state: CardState) {
	let timer: ReturnType<typeof setTimeout> | undefined;
	await Promise.race([
		state.ready,
		new Promise<void>((resolve) => {
			timer = setTimeout(resolve, AFTER_RECORDING_READY_TIMEOUT_MS);
		}),
	]);
	clearTimeout(timer);
	refreshCardSession(state);
}

/**
 * A just-stopped macOS recording gets its system + microphone mix in the background
 * (backgroundAudioMix.ts). Copy, Open and Show in folder hand the file to the user, so they
 * wait for that mix and put it in place first, as the editor's own copy/reveal do. The card
 * is no editor and does not hold the recording, so the mix is published unless an editor
 * shows it meanwhile.
 */
async function finishAudioMix(state: CardState) {
	await backgroundAudioMixer.finish(state.session.videoPath).catch(() => null);
	await refreshCardSize(state);
}

/** The recording file was rewritten (audio mix): show its new size. */
async function refreshCardSize(state: CardState) {
	const stat = await fs.stat(state.session.videoPath).catch(() => null);
	if (card !== state || !stat?.isFile() || stat.size === state.payload.bytes) return;
	state.payload = { ...state.payload, bytes: stat.size };
	const win = getAfterRecordingCardWindow();
	if (win && !win.webContents.isLoading()) {
		ipc.send(win.webContents, "after-recording-card-changed", state.payload);
	}
}

/** The recorder publishes a late webcam to the current session; the card follows it. */
function refreshCardSession(state: CardState) {
	if (
		ipcState.currentRecordingSession &&
		sameSession(ipcState.currentRecordingSession, state.session)
	) {
		state.session = { ...ipcState.currentRecordingSession };
	}
}

/** Delete refused a recording outside the recordings folder. */
class OutsideRecordingsFolderError extends Error {
	constructor() {
		super("Only recordings in the recordings folder can be deleted here.");
		this.name = "OutsideRecordingsFolderError";
	}
}

/** The card shows the code in the user's language; the technical detail goes to the log. */
function cardFailure(
	action: string,
	error: AfterRecordingCardError,
	detail?: unknown,
): AfterRecordingCardActionResult {
	if (detail !== undefined) console.warn(`[after-recording] ${action} failed:`, detail);
	return { success: false, error };
}

/**
 * Sends a recording and every file that belongs to it (sidecars, session manifest, linked
 * webcam) to the Trash. Only recordings in the recordings folder qualify. The video goes last,
 * so a failure part-way leaves it in place for another try. Returns the trashed paths.
 */
export async function trashRecordingBundle(
	session: RecordingSessionData,
	trash: (file: string) => Promise<void> = (file) => shell.trashItem(file),
	// A pending background audio mix must not bring the trashed video back (or leave its
	// staging file behind): stop it first, as the Videos library's delete does.
	discardAudioMix: (video: string) => Promise<void> = (video) =>
		backgroundAudioMixer.discard(video),
): Promise<string[]> {
	const root = await fs.realpath(await getRecordingsDir());
	const video = await fs.realpath(session.videoPath);
	if (path.dirname(video) !== root) {
		throw new OutsideRecordingsFolderError();
	}
	await discardAudioMix(session.videoPath);
	const webcam = session.webcamPath
		? await fs.realpath(session.webcamPath).catch(() => null)
		: null;
	const entries = await fs.readdir(root, { withFileTypes: true });
	const names = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
	const files = selectRecordingBundleFiles(
		names,
		path.basename(video),
		webcam && path.dirname(webcam) === root ? path.basename(webcam) : null,
	)
		.map((name) => path.join(root, name))
		.sort((a, b) => Number(a === video) - Number(b === video));
	for (const file of files) await trash(file);
	return files;
}

function sameSession(a: RecordingSessionData | null, b: RecordingSessionData) {
	return a?.videoPath === b.videoPath;
}

/** Makes the card's recording the one the editor opens (another one may have replaced it). */
async function restoreCardSession(session: RecordingSessionData) {
	if (sameSession(ipcState.currentRecordingSession, session)) return;
	setCurrentVideoPath(session.videoPath);
	setCurrentRecordingSession({ ...session });
	setCurrentProjectPath(null);
	await rememberApprovedLocalReadPath(session.videoPath);
	await rememberApprovedLocalReadPath(session.webcamPath ?? null);
}

function dismissCard(state: CardState) {
	// A slow action must never close the card of a newer recording.
	if (card !== state) return;
	card = null;
	closeAfterRecordingCardWindow();
}

/** Opens the card for the just-finished recording. False when its file is missing. */
async function showAfterRecordingCard(session: RecordingSessionData): Promise<boolean> {
	const stat = await fs.stat(session.videoPath).catch(() => null);
	if (!stat?.isFile()) return false;
	await rememberApprovedLocalReadPath(session.videoPath);
	card = {
		...createReadyGate(),
		session: { ...session },
		payload: {
			id: nextCardId++,
			fileName: path.basename(session.videoPath),
			// Served by the framelo-media: protocol, which checks the path just approved.
			mediaUrl: buildMediaUrl(session.videoPath),
			bytes: stat.size,
		},
	};
	const win = showAfterRecordingCardWindow();
	if (!win.webContents.isLoading()) {
		ipc.send(win.webContents, "after-recording-card-changed", card.payload);
	}
	// Home stays as it was (often hidden) instead of becoming the editor: list the new recording.
	emitRecordingLibraryChanged();
	return true;
}

/** The recorder finished the background work of `videoPath`; refresh the card's size. */
async function markAfterRecordingReady(videoPath: unknown) {
	const current = card;
	const finished = normalizeVideoSourcePath(typeof videoPath === "string" ? videoPath : null);
	if (!current || !finished || finished !== current.session.videoPath) return;
	current.markReady();
	refreshCardSession(current);
	await refreshCardSize(current);
}

async function runAfterRecordingCardAction(
	action: AfterRecordingCardAction,
	openEditor: () => void,
): Promise<AfterRecordingCardActionResult> {
	const current = card;
	if (!current) return cardFailure(action, "unavailable");
	if (action === "copy" || action === "open" || action === "reveal" || action === "delete") {
		await waitUntilReady(current);
	} else {
		refreshCardSession(current);
	}
	// Delete discards the mix instead (trashRecordingBundle).
	if (action === "copy" || action === "open" || action === "reveal") {
		await finishAudioMix(current);
	}
	const video = current.session.videoPath;
	if (action !== "close" && action !== "edit") {
		const stat = await fs.stat(video).catch(() => null);
		if (!stat?.isFile()) return cardFailure(action, "missing");
	}
	switch (action) {
		case "close":
			dismissCard(current);
			return { success: true };
		case "edit":
			// The editor picks up late webcam and audio files itself, as after a normal stop.
			await restoreCardSession(current.session);
			dismissCard(current);
			openEditor();
			return { success: true };
		case "open": {
			const error = await shell.openPath(video);
			return error ? cardFailure(action, "failed", error) : { success: true };
		}
		case "reveal":
			shell.showItemInFolder(video);
			return { success: true };
		case "copy":
			return copyFileToClipboard(video, clipboard);
		case "delete": {
			try {
				await trashRecordingBundle(current.session);
			} finally {
				// A failure part-way may already have trashed sidecars the library lists.
				emitRecordingLibraryChanged();
			}
			if (sameSession(ipcState.currentRecordingSession, current.session)) {
				setCurrentVideoPath(null);
				setCurrentRecordingSession(null);
			}
			dismissCard(current);
			return { success: true };
		}
	}
}

/**
 * `recording-finished` replaces `switch-to-editor` at the end of a recording: it opens the
 * editor (default) or, when Preferences opt into it, the after-recording card.
 */
export function registerAfterRecordingCardHandlers({ openEditor }: { openEditor: () => void }) {
	ipc.handle("recording-finished", async () => {
		const behaviour = parseAfterRecordingBehaviour(readAppSetting(AFTER_RECORDING_SETTING));
		const session = ipcState.currentRecordingSession;
		if (behaviour === "showCard" && session) {
			try {
				// The recorder bar stays up (in recording preparation) next to the card.
				if (await showAfterRecordingCard(session)) return { view: "card" as const };
			} catch (error) {
				console.warn(
					"[after-recording] Could not show the card; opening the editor:",
					error,
				);
			}
		}
		openEditor();
		return { view: "editor" as const };
	});
	ipc.handle("after-recording-card:get", () => card?.payload ?? null);
	ipc.handle("after-recording-card:recording-ready", (_event, videoPath: unknown) =>
		markAfterRecordingReady(videoPath),
	);
	ipc.handle("after-recording-card:action", async (event, action: unknown) => {
		if (event.sender !== getAfterRecordingCardWindow()?.webContents) {
			return cardFailure(String(action), "failed", "not the after-recording card");
		}
		if (!isAfterRecordingCardAction(action)) {
			return cardFailure(String(action), "failed", "unknown action");
		}
		try {
			return await runAfterRecordingCardAction(action, openEditor);
		} catch (error) {
			return cardFailure(
				action,
				error instanceof OutsideRecordingsFolderError ? "outsideRecordings" : "failed",
				error,
			);
		}
	});
}
