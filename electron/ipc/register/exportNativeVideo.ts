import { randomUUID } from "node:crypto";
import path from "node:path";
import { app, type WebContents } from "electron";
import * as ipc from "../../ipcCore/typedIpc";
import { getExportHardwareInfo } from "../export/exportHardwareInfo";
import {
	cancelNativeVideoExportSession,
	enqueueNativeVideoExportFrameWrites,
	getNativeVideoExportSessionError,
	type NativeVideoExportSession,
	nativeVideoExportSessions,
	sendNativeVideoExportWriteFrameResult,
	settleNativeVideoExportWriteFrameRequest,
	startNativeVideoExportSession,
} from "../export/native-video";
import {
	isHardwareAcceleratedVideoEncoder,
	resolveNativeVideoEncoder,
} from "../export/nativeVideoEncoder";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import { probeNativeVideoMetadata } from "../ffmpeg/metadata";
import {
	buildNativeEncodedStreamExportArgs,
	buildNativeVideoExportArgs,
	getNativeVideoInputByteSize,
	isNativeVideoEncodedStreamInputMode,
	type NativeExportEncodingMode,
	type NativeVideoExportInputMode,
} from "../nativeVideoExport";
import { resolveApprovedLocalMediaPath } from "../project/manager";

type NativeVideoExportStartOptions = {
	width: number;
	height: number;
	frameRate: number;
	bitrate: number;
	encodingMode: NativeExportEncodingMode;
	inputMode?: NativeVideoExportInputMode;
};

function errorMessage(error: unknown) {
	return error instanceof Error ? error.message : String(error);
}

/** The encoder name and FFmpeg arguments for a new native export session. */
async function resolveNativeVideoExportEncoding(
	ffmpegPath: string,
	inputMode: NativeVideoExportInputMode,
	options: NativeVideoExportStartOptions,
	outputPath: string,
) {
	if (isNativeVideoEncodedStreamInputMode(inputMode)) {
		// Pre-encoded H.264/HEVC Annex B from browser VideoEncoder — just stream-copy into MP4
		return {
			encoderName: inputMode === "hevc-stream" ? "hevc-stream-copy" : "h264-stream-copy",
			ffmpegArgs: buildNativeEncodedStreamExportArgs({
				inputMode,
				frameRate: options.frameRate,
				outputPath,
			}),
		};
	}

	const encoderName = await resolveNativeVideoEncoder(ffmpegPath, options.encodingMode);
	return {
		encoderName,
		ffmpegArgs: buildNativeVideoExportArgs(encoderName, options, outputPath),
	};
}

async function startNativeVideoExport(sender: WebContents, options: NativeVideoExportStartOptions) {
	try {
		if (options.width % 2 !== 0 || options.height % 2 !== 0) {
			throw new Error("Native export requires even output dimensions");
		}

		const ffmpegPath = getFfmpegBinaryPath();
		const inputMode = options.inputMode ?? "rawvideo";
		const sessionId = `framelo-export-${Date.now()}-${randomUUID().slice(0, 8)}`;
		const outputPath = path.join(app.getPath("temp"), `${sessionId}.mp4`);
		const { encoderName, ffmpegArgs } = await resolveNativeVideoExportEncoding(
			ffmpegPath,
			inputMode,
			options,
			outputPath,
		);

		const session = startNativeVideoExportSession({
			ffmpegPath,
			ffmpegArgs,
			outputPath,
			inputMode,
			// For rawvideo, frames are a fixed RGBA size. For encoded streams, chunks are variable.
			inputByteSize:
				inputMode === "rawvideo"
					? getNativeVideoInputByteSize(options.width, options.height)
					: 0,
			encoderName,
			sender,
		});
		nativeVideoExportSessions.set(sessionId, session);

		console.log(
			`[native-export] Started ${isHardwareAcceleratedVideoEncoder(encoderName) ? "hardware" : "software"} session ${sessionId} with ${encoderName}`,
		);

		return {
			success: true,
			sessionId,
			encoderName,
		};
	} catch (error) {
		console.error("[native-export] Failed to start native video export session:", error);
		return {
			success: false,
			error: String(error),
		};
	}
}

/**
 * The live session a frame-write request targets. Answers the request and returns null when
 * the session is unknown or cancelled.
 */
function acceptNativeVideoWriteRequest(
	sender: WebContents,
	sessionId: string,
	requestId: number,
): NativeVideoExportSession | null {
	const session = nativeVideoExportSessions.get(sessionId);
	if (!session) {
		sendNativeVideoExportWriteFrameResult(sender, sessionId, requestId, {
			success: false,
			error: "Invalid native export session",
		});
		return null;
	}

	session.sender = sender;
	session.pendingWriteRequestIds.add(requestId);

	if (session.terminating) {
		settleNativeVideoExportWriteFrameRequest(sessionId, session, requestId, {
			success: false,
			error: "Native video export session was cancelled",
		});
		return null;
	}

	return session;
}

/** Answers a frame-write request once its queued write has gone to the encoder. */
function settleNativeVideoWriteWhenDone(
	sessionId: string,
	session: NativeVideoExportSession,
	requestId: number,
	write: Promise<void>,
) {
	void write
		.then(() => {
			settleNativeVideoExportWriteFrameRequest(sessionId, session, requestId, {
				success: true,
			});
		})
		.catch((error) => {
			session.stdinError = error instanceof Error ? error : new Error(String(error));
			settleNativeVideoExportWriteFrameRequest(sessionId, session, requestId, {
				success: false,
				error: getNativeVideoExportSessionError(session, session.stdinError.message),
			});
		});
}

function writeNativeVideoExportFrames(
	sender: WebContents,
	payload: { sessionId: string; requestId: number; frameDataList: Uint8Array[] },
) {
	const sessionId = payload?.sessionId;
	const requestId = payload?.requestId;
	const frameDataList = payload?.frameDataList;

	if (
		typeof sessionId !== "string" ||
		typeof requestId !== "number" ||
		!Array.isArray(frameDataList) ||
		frameDataList.length === 0
	) {
		return;
	}

	const session = acceptNativeVideoWriteRequest(sender, sessionId, requestId);
	if (!session) {
		return;
	}

	if (
		!isNativeVideoEncodedStreamInputMode(session.inputMode) &&
		frameDataList.some((frameData) => frameData.byteLength !== session.inputByteSize)
	) {
		settleNativeVideoExportWriteFrameRequest(sessionId, session, requestId, {
			success: false,
			error: "Native video export batch contained invalid frame sizes",
		});
		return;
	}

	settleNativeVideoWriteWhenDone(
		sessionId,
		session,
		requestId,
		enqueueNativeVideoExportFrameWrites(session, frameDataList),
	);
}

async function resolveAllowedReadableFilePath(filePath: string, label: string) {
	if (typeof filePath !== "string" || filePath.trim().length === 0) {
		throw new Error(`${label} requires a file path`);
	}

	const resolvedMediaPath = await resolveApprovedLocalMediaPath(filePath);
	if (!resolvedMediaPath) {
		throw new Error(`${label} is not an approved readable media file`);
	}

	return resolvedMediaPath;
}

async function probeApprovedNativeVideoMetadata(filePath: string) {
	try {
		if (typeof filePath !== "string" || filePath.trim().length === 0) {
			throw new Error("Native metadata probe requires a file path");
		}

		const resolvedFilePath = await resolveAllowedReadableFilePath(
			filePath,
			"Native metadata probe",
		);
		const metadata = await probeNativeVideoMetadata(getFfmpegBinaryPath(), resolvedFilePath);
		return {
			success: true,
			metadata,
		};
	} catch (error) {
		console.warn("[probe-native-video-metadata] Failed:", error);
		return {
			success: false,
			error: errorMessage(error),
		};
	}
}

/** Native (FFmpeg) export sessions: start, frame writes, cancel, and the probes the exporter runs first. */
export function registerNativeVideoExportHandlers() {
	ipc.handle("native-video-export-start", (event, options: NativeVideoExportStartOptions) =>
		startNativeVideoExport(event.sender, options),
	);

	ipc.handle("probe-native-video-metadata", (_, filePath: string) =>
		probeApprovedNativeVideoMetadata(filePath),
	);

	ipc.handle("get-export-hardware-info", async () => {
		try {
			return {
				success: true,
				hardware: await getExportHardwareInfo(),
			};
		} catch (error) {
			console.warn("[export-hardware-info] Failed:", error);
			return {
				success: false,
				error: errorMessage(error),
			};
		}
	});

	ipc.on("native-video-export-write-frames-async", (event, payload) =>
		writeNativeVideoExportFrames(event.sender, payload),
	);

	ipc.handle("native-video-export-cancel", async (_, sessionId: string) => {
		const session = nativeVideoExportSessions.get(sessionId);
		if (session) {
			await cancelNativeVideoExportSession(sessionId, session);
		}
		return { success: true };
	});
}
