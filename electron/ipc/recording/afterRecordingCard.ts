// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src-tauri/src/recording.rs
// (after a studio recording, PostStudioRecordingBehaviour picks the editor or the recordings
// overlay) and apps/desktop/src/routes/recordings-overlay.tsx (Close, Edit, Open, Copy actions).
import fs from "node:fs/promises";
import path from "node:path";
import { clipboard, nativeImage, shell, type WebContents } from "electron";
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
import { createIdleTrayIcon } from "../../trayIcon";
import {
	closeAfterRecordingCardWindow,
	getAfterRecordingCardWindow,
	setAfterRecordingCardCollapsed,
	showAfterRecordingCardWindow,
} from "../../windows";
import { copyFileToClipboard } from "../export/fileClipboard";
import { transcodeMp4ToGif } from "../export/gifTranscode";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import { probeNativeVideoMetadata } from "../ffmpeg/metadata";
import { rememberApprovedLocalReadPath } from "../project/manager";
import { backgroundAudioMixer } from "./backgroundAudioMix";
import { emitRecordingLibraryChanged } from "./events";
import { selectRecordingBundleFiles } from "./recordingFiles";

type CardState = {
	payload: AfterRecordingCardPayload;
	gifPath?: string;
	encoding?: Promise<void>;
	dragging?: boolean;
	session: RecordingSessionData;
	/**
	 * Settles once the recorder has finished the recording's background work (webcam file,
	 * microphone sidecar), so Copy, Open and Delete act on the final files.
	 */
	ready: Promise<void>;
	markReady: () => void;
};

let card: CardState | null = null;
let onLibraryChanged: (() => void) | undefined;
function libraryChanged() {
	emitRecordingLibraryChanged();
	onLibraryChanged?.();
}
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
	pushCard(state);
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
	libraryChanged();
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

function pushCard(state: CardState) {
	const win = getAfterRecordingCardWindow();
	if (card === state && win && !win.webContents.isLoading())
		ipc.send(win.webContents, "after-recording-card-changed", state.payload);
}

async function encodeGif(state: CardState) {
	const inputPath = state.session.videoPath;
	const root = await getRecordingsDir();
	const folder = await fs.mkdtemp(path.join(root, ".quick-gif-"));
	const outputPath = path.join(folder, "output.gif");
	try {
		const ffmpegPath = getFfmpegBinaryPath();
		const { duration } = await probeNativeVideoMetadata(ffmpegPath, inputPath);
		await transcodeMp4ToGif({
			ffmpegPath,
			inputPath,
			outputPath,
			palettePath: path.join(folder, "palette.png"),
			frameRate: 15,
			durationSec: duration,
			onProgress(progress) {
				const win = getAfterRecordingCardWindow();
				if (card === state && win)
					ipc.send(win.webContents, "after-recording-card-gif-progress", {
						cardId: state.payload.id,
						progress,
					});
			},
		});
		const base = path.parse(inputPath).name;
		let file = path.join(root, base + ".gif");
		try {
			await fs.link(outputPath, file);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			file = path.join(root, base + "-" + path.basename(folder).slice(-6) + ".gif");
			await fs.link(outputPath, file);
		}
		await rememberApprovedLocalReadPath(file);
		state.gifPath = file;
		state.payload = { ...state.payload, gifReady: true, gifFileName: path.basename(file) };
		pushCard(state);
		libraryChanged();
	} finally {
		await fs.rm(folder, { recursive: true, force: true });
	}
}

async function startDrag(sender: WebContents, state: CardState) {
	if (state.dragging) return;
	state.dragging = true;
	try {
		await waitUntilReady(state);
		if (!state.gifPath) await finishAudioMix(state);
		const file = state.gifPath ?? state.session.videoPath;
		if (!(await fs.stat(file).catch(() => null))?.isFile()) return;
		const size = { width: 48, height: 48 };
		const preview = await nativeImage.createThumbnailFromPath(file, size).catch(() => null);
		if (card !== state || sender !== getAfterRecordingCardWindow()?.webContents) return;
		sender.startDrag({
			file,
			icon: preview && !preview.isEmpty() ? preview.resize(size) : createIdleTrayIcon(),
		});
	} finally {
		state.dragging = false;
	}
}

async function deleteCardRecording(current: CardState) {
	try {
		await trashRecordingBundle(current.session);
	} finally {
		libraryChanged();
	}
	if (sameSession(ipcState.currentRecordingSession, current.session)) {
		setCurrentVideoPath(null);
		setCurrentRecordingSession(null);
	}
	dismissCard(current);
}

async function prepareAction(action: AfterRecordingCardAction, current: CardState) {
	if (action === "close" || action === "edit") refreshCardSession(current);
	else {
		await waitUntilReady(current);
		const useGif = action !== "delete" && current.gifPath;
		if (action !== "delete" && !useGif) await finishAudioMix(current);
		const stat = await fs.stat(useGif || current.session.videoPath).catch(() => null);
		if (!stat?.isFile()) return "missing";
	}
	if (card !== current && action !== "delete") return "unavailable";
	return null;
}

async function runAfterRecordingCardAction(
	action: AfterRecordingCardAction,
	openEditor: () => void,
): Promise<AfterRecordingCardActionResult> {
	const current = card;
	if (!current) return cardFailure(action, "unavailable");
	const failure = await prepareAction(action, current);
	if (failure) return cardFailure(action, failure);
	const video = current.gifPath ?? current.session.videoPath;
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
		case "quickGif":
			if (current.gifPath) return copyFileToClipboard(current.gifPath, clipboard);
			current.encoding ??= encodeGif(current).finally(() => {
				current.encoding = undefined;
			});
			await current.encoding;
			return { success: true };
		case "delete":
			await current.encoding;
			await deleteCardRecording(current);
			return { success: true };
	}
}

/**
 * `recording-finished` replaces `switch-to-editor` at the end of a recording: it opens the
 * editor (default) or, when Preferences opt into it, the after-recording card.
 */
export function registerAfterRecordingCardHandlers(options: {
	openEditor: () => void;
	libraryChanged?: () => void;
	onEditorPresented?: (videoPath: string) => void;
}) {
	const { openEditor } = options;
	onLibraryChanged = options.libraryChanged;
	const present = async () => {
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
		if (session) options.onEditorPresented?.(session.videoPath);
		return { view: "editor" as const };
	};
	ipc.handle("recording-finished", present);
	ipc.on("after-recording-card:start-drag", ({ sender }) => {
		if (card && sender === getAfterRecordingCardWindow()?.webContents)
			void startDrag(sender, card).catch((error) =>
				console.warn("Could not drag recording", error),
			);
	});
	ipc.handle("after-recording-card:set-collapsed", ({ sender }, collapsed) => ({
		success:
			typeof collapsed === "boolean" &&
			sender === getAfterRecordingCardWindow()?.webContents &&
			setAfterRecordingCardCollapsed(collapsed),
	}));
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
	return async () => {
		const result = await present();
		if (result.view === "card") card?.markReady();
	};
}
