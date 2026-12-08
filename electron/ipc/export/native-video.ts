import { type ChildProcessByStdio, spawn } from "node:child_process";
import { rmSync } from "node:fs";
import type { Readable, Writable } from "node:stream";
import type { WebContents } from "electron";
import * as ipc from "../../ipcCore/typedIpc";
import {
	isNativeVideoEncodedStreamInputMode,
	type NativeVideoExportInputMode,
} from "../nativeVideoExport";
import { removeTemporaryExportFile } from "./exportFiles";
import type { PreparedNativeExportAudio } from "./nativeExportAudio";

export type NativeVideoExportSession = {
	ffmpegProcess: ChildProcessByStdio<Writable, null, Readable>;
	outputPath: string;
	inputByteSize: number;
	inputMode: NativeVideoExportInputMode;
	maxQueuedWriteBytes: number;
	stderrOutput: string;
	encoderName: string;
	processError: Error | null;
	stdinError: Error | null;
	terminating: boolean;
	writeSequence: Promise<void>;
	completionPromise: Promise<void>;
	sender: WebContents | null;
	pendingWriteRequestIds: Set<number>;
	/** Edited audio encoded to AAC while the video was still rendering. */
	preparedAudio?: Promise<PreparedNativeExportAudio> | null;
	/** Source audio codec probed while the video was still rendering. */
	probedAudioSourceCodec?: string | null;
};

export const nativeVideoExportSessions = new Map<string, NativeVideoExportSession>();

// before-quit does not await promises: asynchronous removal can leave export
// intermediates behind when Electron exits. These paths belong only to active
// export sessions, and deletion must finish before this hook returns.
function removeExportArtifactOnQuit(filePath: string) {
	try {
		rmSync(filePath, { force: true });
	} catch {
		// Quitting must still succeed if an export artifact cannot be removed.
	}
}

export function discardPreparedNativeExportAudio(session: NativeVideoExportSession) {
	const preparedAudio = session.preparedAudio;
	session.preparedAudio = null;
	void preparedAudio
		?.then((prepared) => removeTemporaryExportFile(prepared.audioPath))
		.catch(() => undefined);
}

export function cleanupNativeVideoExportSessions() {
	for (const [sessionId, session] of nativeVideoExportSessions) {
		session.terminating = true;
		discardPreparedNativeExportAudio(session);
		try {
			if (!session.ffmpegProcess.stdin.destroyed) {
				session.ffmpegProcess.stdin.destroy();
			}
		} catch {
			/* stream may already be closed */
		}
		try {
			session.ffmpegProcess.kill("SIGKILL");
		} catch {
			/* process may already be exited */
		}
		// native-video-export-finish hands session.outputPath to the muxer
		// (which consumes it) and the cancel path already removes it. When
		// cleanup runs from before-quit we've bypassed both, so unlink the
		// encoder's mp4 intermediate best-effort. Mirror the cancel handler
		// and also drop the "-final.mp4" mux sidecar if the mux was in flight.
		removeExportArtifactOnQuit(session.outputPath);
		removeExportArtifactOnQuit(session.outputPath.replace(/\.mp4$/, "-final.mp4"));
		nativeVideoExportSessions.delete(sessionId);
	}
}

function getNativeVideoExportMaxQueuedWriteBytes(inputByteSize: number) {
	if (inputByteSize === 0) return 8 * 1024 * 1024;
	return Math.min(64 * 1024 * 1024, Math.max(16 * 1024 * 1024, inputByteSize * 4));
}

type NativeVideoExportSettle = {
	resolve: () => void;
	reject: (error: Error) => void;
};

function handleNativeVideoExportProcessError(
	session: NativeVideoExportSession,
	error: unknown,
	{ resolve, reject }: NativeVideoExportSettle,
) {
	const processError = error instanceof Error ? error : new Error(String(error));
	if (session.terminating) {
		resolve();
		return;
	}

	session.processError = processError;
	reject(processError);
}

function handleNativeVideoExportStdinError(session: NativeVideoExportSession, error: unknown) {
	const stdinError = error instanceof Error ? error : new Error(String(error));
	if (session.terminating && isIgnorableNativeVideoExportStreamError(stdinError)) {
		return;
	}

	session.stdinError = stdinError;
}

function handleNativeVideoExportProcessClose(
	session: NativeVideoExportSession,
	code: number | null,
	signal: NodeJS.Signals | null,
	{ resolve, reject }: NativeVideoExportSettle,
) {
	if (session.terminating) {
		resolve();
		return;
	}

	if (code === 0) {
		resolve();
		return;
	}

	const signalSuffix = signal ? ` (signal ${signal})` : "";
	reject(
		new Error(
			getNativeVideoExportSessionError(
				session,
				`FFmpeg exited with code ${code ?? "unknown"}${signalSuffix}`,
			),
		),
	);
}

/** Spawns the FFmpeg encoder for a native export and tracks its process as a session. */
export function startNativeVideoExportSession(options: {
	ffmpegPath: string;
	ffmpegArgs: string[];
	outputPath: string;
	inputMode: NativeVideoExportInputMode;
	inputByteSize: number;
	encoderName: string;
	sender: WebContents;
}): NativeVideoExportSession {
	const { inputMode, inputByteSize } = options;
	const ffmpegProcess = spawn(options.ffmpegPath, options.ffmpegArgs, {
		stdio: ["pipe", "ignore", "pipe"],
	});

	const session: NativeVideoExportSession = {
		ffmpegProcess,
		outputPath: options.outputPath,
		inputByteSize,
		inputMode,
		maxQueuedWriteBytes: isNativeVideoEncodedStreamInputMode(inputMode)
			? 32 * 1024 * 1024
			: getNativeVideoExportMaxQueuedWriteBytes(inputByteSize),
		stderrOutput: "",
		encoderName: options.encoderName,
		processError: null,
		stdinError: null,
		terminating: false,
		writeSequence: Promise.resolve(),
		sender: options.sender,
		pendingWriteRequestIds: new Set<number>(),
		completionPromise: new Promise<void>((resolve, reject) => {
			const settle = { resolve, reject };
			ffmpegProcess.once("error", (error) =>
				handleNativeVideoExportProcessError(session, error, settle),
			);
			ffmpegProcess.stdin.once("error", (error) =>
				handleNativeVideoExportStdinError(session, error),
			);
			ffmpegProcess.once("close", (code, signal) =>
				handleNativeVideoExportProcessClose(session, code, signal, settle),
			);
		}),
	};
	void session.completionPromise.catch(() => undefined);

	ffmpegProcess.stderr.on("data", (chunk: Buffer) => {
		session.stderrOutput += chunk.toString();
	});

	return session;
}

/** Stops a session's encoder and removes its output after the renderer cancels the export. */
export async function cancelNativeVideoExportSession(
	sessionId: string,
	session: NativeVideoExportSession,
) {
	session.terminating = true;
	nativeVideoExportSessions.delete(sessionId);
	discardPreparedNativeExportAudio(session);
	flushNativeVideoExportPendingWriteRequests(
		sessionId,
		session,
		"Native video export session was cancelled",
	);

	try {
		if (!session.ffmpegProcess.stdin.destroyed && !session.ffmpegProcess.stdin.writableEnded) {
			session.ffmpegProcess.stdin.destroy();
		}
	} catch {
		// Stream may already be closed.
	}

	try {
		session.ffmpegProcess.kill("SIGKILL");
	} catch {
		// Process may already be closed.
	}

	await session.completionPromise.catch(() => undefined);
	await removeTemporaryExportFile(session.outputPath);
}

export function getNativeVideoExportSessionError(
	session: NativeVideoExportSession,
	fallback: string,
) {
	return (
		session.stdinError?.message ||
		session.processError?.message ||
		session.stderrOutput.trim() ||
		fallback
	);
}

export function sendNativeVideoExportWriteFrameResult(
	sender: WebContents | null | undefined,
	sessionId: string,
	requestId: number,
	result: { success: boolean; error?: string },
) {
	if (!sender || sender.isDestroyed()) {
		return;
	}

	ipc.send(sender, "native-video-export-write-frame-result", {
		sessionId,
		requestId,
		...result,
	});
}

export function settleNativeVideoExportWriteFrameRequest(
	sessionId: string,
	session: NativeVideoExportSession,
	requestId: number,
	result: { success: boolean; error?: string },
) {
	session.pendingWriteRequestIds.delete(requestId);
	sendNativeVideoExportWriteFrameResult(session.sender, sessionId, requestId, result);
}

export function flushNativeVideoExportPendingWriteRequests(
	sessionId: string,
	session: NativeVideoExportSession,
	error: string,
) {
	for (const requestId of session.pendingWriteRequestIds) {
		sendNativeVideoExportWriteFrameResult(session.sender, sessionId, requestId, {
			success: false,
			error,
		});
	}

	session.pendingWriteRequestIds.clear();
}

function isIgnorableNativeVideoExportStreamError(error: Error | null | undefined): boolean {
	if (!error) {
		return false;
	}

	const errno = error as NodeJS.ErrnoException;
	return (
		errno.code === "EPIPE" ||
		errno.code === "ERR_STREAM_DESTROYED" ||
		/broken pipe|stream destroyed|eof/i.test(error.message)
	);
}

async function waitForNativeVideoExportDrain(session: NativeVideoExportSession) {
	if (
		session.stdinError ||
		session.processError ||
		session.ffmpegProcess.stdin.destroyed ||
		session.ffmpegProcess.stdin.writableEnded ||
		!session.ffmpegProcess.stdin.writable ||
		session.ffmpegProcess.stdin.writableLength <= 0
	) {
		return;
	}

	await new Promise<void>((resolve, reject) => {
		const timeout = setTimeout(() => {
			cleanup();
			reject(
				new Error("Timed out while waiting for native export writer backpressure to clear"),
			);
		}, 15000);

		const cleanup = () => {
			clearTimeout(timeout);
			session.ffmpegProcess.stdin.off("drain", handleDrain);
			session.ffmpegProcess.stdin.off("error", handleError);
			session.ffmpegProcess.off("close", handleClose);
		};

		const handleDrain = () => {
			cleanup();
			resolve();
		};

		const handleError = (error: Error) => {
			cleanup();
			reject(error);
		};

		const handleClose = () => {
			cleanup();
			reject(
				new Error(
					getNativeVideoExportSessionError(
						session,
						"Native video export writer closed before draining",
					),
				),
			);
		};

		session.ffmpegProcess.stdin.once("drain", handleDrain);
		session.ffmpegProcess.stdin.once("error", handleError);
		session.ffmpegProcess.once("close", handleClose);
	});
}

function getNativeVideoExportFrameLength(frameData: Uint8Array | ArrayBuffer) {
	return frameData.byteLength;
}

async function writeNativeVideoExportFrame(
	session: NativeVideoExportSession,
	frameData: Uint8Array | ArrayBuffer,
) {
	if (
		!isNativeVideoEncodedStreamInputMode(session.inputMode) &&
		getNativeVideoExportFrameLength(frameData) !== session.inputByteSize
	) {
		throw new Error(
			`Native video export expected ${session.inputByteSize} bytes per frame but received ${getNativeVideoExportFrameLength(frameData)}`,
		);
	}

	if (
		session.stdinError ||
		session.processError ||
		session.ffmpegProcess.stdin.destroyed ||
		session.ffmpegProcess.stdin.writableEnded ||
		!session.ffmpegProcess.stdin.writable
	) {
		throw new Error(
			getNativeVideoExportSessionError(
				session,
				"Native video export encoder is not accepting frames",
			),
		);
	}

	const frameBuffer =
		frameData instanceof ArrayBuffer
			? Buffer.from(frameData)
			: Buffer.from(frameData.buffer, frameData.byteOffset, frameData.byteLength);

	try {
		session.ffmpegProcess.stdin.write(frameBuffer);
	} catch (error) {
		session.stdinError = error instanceof Error ? error : new Error(String(error));
		throw session.stdinError;
	}

	if (session.ffmpegProcess.stdin.writableLength >= session.maxQueuedWriteBytes) {
		try {
			await waitForNativeVideoExportDrain(session);
		} catch (error) {
			session.stdinError = error instanceof Error ? error : new Error(String(error));
			throw session.stdinError;
		}
	}
}

export async function enqueueNativeVideoExportFrameWrites(
	session: NativeVideoExportSession,
	frameDataList: Array<Uint8Array | ArrayBuffer>,
) {
	const writePromise = session.writeSequence.then(async () => {
		if (session.terminating) {
			throw new Error("Native video export session was cancelled");
		}

		for (const frameData of frameDataList) {
			await writeNativeVideoExportFrame(session, frameData);
		}
	});

	session.writeSequence = writePromise.catch(() => undefined);
	await writePromise;
}
