import * as ipc from "../../ipcCore/typedIpc";
import { getInMemoryExportTooLargeMessage, removeTemporaryExportFile } from "../export/exportFiles";
import {
	isOwnedExportPath,
	registerOwnedExportPath,
	releaseOwnedExportPath,
} from "../export/exportStream";
import {
	discardPreparedNativeExportAudio,
	flushNativeVideoExportPendingWriteRequests,
	type NativeVideoExportSession,
	nativeVideoExportSessions,
} from "../export/native-video";
import {
	buildPreparedAudioMuxOptions,
	muxExportedVideoAudioBuffer,
	muxNativeVideoExportAudio,
	type PreparedNativeExportAudio,
	prepareNativeExportAudio,
	prepareNativeExportSourceAudio,
	probeAudioStreamCodec,
} from "../export/nativeExportAudio";
import { needsPreparedSourceAudio } from "../export/nativeExportAudioArgs";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import type { NativeVideoExportFinishOptions } from "../nativeVideoExport";
import { backgroundAudioMixer } from "../recording/backgroundAudioMix";

const INVALID_SESSION = { success: false, error: "Invalid native export session" } as const;
const CANCELLED_SESSION = {
	success: false,
	error: "Native video export session was cancelled",
} as const;

/** A just-stopped recording is read only once its background audio mix has finished. */
async function waitForSourceAudioMix(...sourcePaths: Array<string | null | undefined>) {
	await Promise.all(
		sourcePaths
			.filter(
				(sourcePath): sourcePath is string =>
					typeof sourcePath === "string" && sourcePath.length > 0,
			)
			.map((sourcePath) => backgroundAudioMixer.waitForMix(sourcePath)),
	);
}

/** Whether the session is still the live, uncancelled session for this id (not cancelled meanwhile). */
function isCurrentSession(sessionId: string, session: NativeVideoExportSession) {
	return nativeVideoExportSessions.get(sessionId) === session && !session.terminating;
}

function getLiveSession(sessionId: string) {
	const session = nativeVideoExportSessions.get(sessionId);
	return session && !session.terminating ? session : null;
}

function errorMessage(error: unknown) {
	return error instanceof Error ? error.message : String(error);
}

async function prepareEditedAudio(
	sessionId: string,
	payload?: { editedAudioData?: ArrayBuffer; editedAudioMimeType?: string | null },
) {
	const session = getLiveSession(sessionId);
	if (!session) {
		return INVALID_SESSION;
	}
	if (!(payload?.editedAudioData instanceof ArrayBuffer)) {
		return { success: false, error: "Edited audio data is missing" };
	}

	discardPreparedNativeExportAudio(session);
	const preparedAudio = prepareNativeExportAudio(
		payload.editedAudioData,
		payload.editedAudioMimeType,
	);
	session.preparedAudio = preparedAudio;
	try {
		await preparedAudio;
		if (!isCurrentSession(sessionId, session)) {
			// Cancelled while encoding; the cancel path already discarded it.
			return CANCELLED_SESSION;
		}
		return { success: true };
	} catch (error) {
		if (session.preparedAudio === preparedAudio) {
			session.preparedAudio = null;
		}
		console.warn("[native-export] Failed to prepare edited audio:", error);
		return {
			success: false,
			error: errorMessage(error),
		};
	}
}

/**
 * Sidecar tracks arrive without codec metadata; probing while the video is still encoding
 * keeps the finalize step from doing it afterwards. Null when the session went away meanwhile.
 */
async function withProbedSourceCodec(
	sessionId: string,
	session: NativeVideoExportSession,
	muxOptions: NativeVideoExportFinishOptions,
): Promise<NativeVideoExportFinishOptions | null> {
	if (
		muxOptions.audioMode !== "copy-source" ||
		!muxOptions.audioSourcePath ||
		muxOptions.audioSourceCodec
	) {
		return muxOptions;
	}

	const probedCodec = await probeAudioStreamCodec(
		getFfmpegBinaryPath(),
		muxOptions.audioSourcePath,
	).catch(() => null);
	if (!isCurrentSession(sessionId, session)) {
		return null;
	}
	if (!probedCodec) {
		return muxOptions;
	}
	session.probedAudioSourceCodec = probedCodec;
	return { ...muxOptions, audioSourceCodec: probedCodec };
}

async function prepareMuxAudio(
	sessionId: string,
	options?: NativeVideoExportFinishOptions,
): Promise<{ success: boolean; prepared?: boolean; error?: string }> {
	const session = getLiveSession(sessionId);
	if (!session) {
		return INVALID_SESSION;
	}

	let preparedAudio: Promise<PreparedNativeExportAudio> | null = null;
	try {
		await waitForSourceAudioMix(options?.audioSourcePath);
		const muxOptions = await withProbedSourceCodec(sessionId, session, options ?? {});
		if (!muxOptions) {
			return CANCELLED_SESSION;
		}

		if (!needsPreparedSourceAudio(muxOptions)) {
			return { success: true, prepared: false };
		}

		discardPreparedNativeExportAudio(session);
		preparedAudio = prepareNativeExportSourceAudio(muxOptions);
		session.preparedAudio = preparedAudio;
		await preparedAudio;
		if (!isCurrentSession(sessionId, session)) {
			return CANCELLED_SESSION;
		}
		return { success: true, prepared: true };
	} catch (error) {
		if (preparedAudio && session.preparedAudio === preparedAudio) {
			session.preparedAudio = null;
		}
		console.warn("[native-export] Failed to prepare source audio:", error);
		return {
			success: false,
			error: errorMessage(error),
		};
	}
}

/** Closes the encoder's input and waits for FFmpeg to finish writing the video. */
async function finishEncoding(session: NativeVideoExportSession) {
	await session.writeSequence;
	if (!session.ffmpegProcess.stdin.destroyed && !session.ffmpegProcess.stdin.writableEnded) {
		session.ffmpegProcess.stdin.end();
	}
	await session.completionPromise;
}

/** The final mux options, using the codec probed and the audio prepared during encoding. */
async function resolveFinishMuxOptions(
	session: NativeVideoExportSession,
	options: NativeVideoExportFinishOptions,
) {
	let muxOptions = options;
	if (
		muxOptions.audioMode === "copy-source" &&
		!muxOptions.audioSourceCodec &&
		session.probedAudioSourceCodec
	) {
		muxOptions = {
			...muxOptions,
			audioSourceCodec: session.probedAudioSourceCodec,
		};
	}
	let preparedAudio: PreparedNativeExportAudio | null = null;
	if (muxOptions.usePreparedAudio) {
		preparedAudio = session.preparedAudio ? await session.preparedAudio : null;
		if (!preparedAudio) {
			throw new Error("Prepared export audio is unavailable");
		}
		muxOptions = buildPreparedAudioMuxOptions(preparedAudio, muxOptions);
	}
	return { muxOptions, preparedAudio };
}

async function finishNativeVideoExport(
	sessionId: string,
	options?: NativeVideoExportFinishOptions,
) {
	const session = nativeVideoExportSessions.get(sessionId);
	if (!session) {
		return INVALID_SESSION;
	}

	try {
		await finishEncoding(session);
		await waitForSourceAudioMix(options?.audioSourcePath);
		const { muxOptions, preparedAudio } = await resolveFinishMuxOptions(session, options ?? {});
		const preparedAudioPath = preparedAudio?.audioPath ?? null;

		const finalized = await muxNativeVideoExportAudio(session.outputPath, muxOptions).finally(
			async () => {
				if (preparedAudioPath) {
					session.preparedAudio = null;
					await removeTemporaryExportFile(preparedAudioPath);
				}
			},
		);
		// Drop audio that was prepared but not used (renderer fell back).
		discardPreparedNativeExportAudio(session);
		nativeVideoExportSessions.delete(sessionId);
		// Register the finalized path so only app-produced paths can flow back
		// through finalize-exported-video / discard-exported-temp.
		registerOwnedExportPath(finalized.outputPath);
		if (finalized.outputPath !== session.outputPath) {
			// muxNativeVideoExportAudio removes the intermediate on success, but
			// clear our registry entry defensively in case a future refactor
			// changes that contract.
			releaseOwnedExportPath(session.outputPath);
		}

		// Return a temp path instead of reading the file back into memory so we
		// never hit V8's per-ArrayBuffer limit on >2 GiB exports. The renderer
		// uses finalize-exported-video to move the file to its final path.
		return {
			success: true,
			tempPath: finalized.outputPath,
			encoderName: session.encoderName,
			metrics: { ...preparedAudio?.metrics, ...finalized.metrics },
		};
	} catch (error) {
		flushNativeVideoExportPendingWriteRequests(sessionId, session, String(error));
		discardPreparedNativeExportAudio(session);
		nativeVideoExportSessions.delete(sessionId);
		await removeTemporaryExportFile(session.outputPath);
		const finalizedSuffix = session.outputPath.replace(/\.mp4$/, "-final.mp4");
		await removeTemporaryExportFile(finalizedSuffix);
		return {
			success: false,
			error: String(error),
		};
	}
}

async function muxExportedVideoAudioFromPath(
	videoPath: string,
	options?: NativeVideoExportFinishOptions,
) {
	if (typeof videoPath !== "string" || !isOwnedExportPath(videoPath)) {
		return {
			success: false,
			error: "Video path is not an app-managed export temp",
		};
	}
	try {
		await waitForSourceAudioMix(options?.audioSourcePath);
		const finalized = await muxNativeVideoExportAudio(videoPath, options ?? {});
		if (finalized.outputPath !== videoPath) {
			registerOwnedExportPath(finalized.outputPath);
			// muxNativeVideoExportAudio removes the intermediate on success, so
			// the input is no longer owned by the registry after the call
			// returns.
			releaseOwnedExportPath(videoPath);
		}
		return {
			success: true,
			tempPath: finalized.outputPath,
			metrics: finalized.metrics,
		};
	} catch (error) {
		// Only clean up the input path if it is still an owned temp (i.e.
		// muxNativeVideoExportAudio failed before consuming it).
		if (isOwnedExportPath(videoPath)) {
			await removeTemporaryExportFile(videoPath);
			releaseOwnedExportPath(videoPath);
		}
		return { success: false, error: String(error) };
	}
}

async function muxExportedVideoAudio(
	videoData: ArrayBuffer,
	options?: NativeVideoExportFinishOptions,
) {
	try {
		const sizeError = getInMemoryExportTooLargeMessage(videoData.byteLength);
		if (sizeError) {
			return {
				success: false,
				error: sizeError,
			};
		}

		await waitForSourceAudioMix(options?.audioSourcePath);
		const result = await muxExportedVideoAudioBuffer(videoData, options ?? {});
		// Register the muxed output so finalize-exported-video / discard-
		// exported-temp accept it. Returning a temp path (instead of the
		// muxed bytes) keeps us off Node's >2 GiB fs.readFile cap and
		// avoids a redundant copy through the renderer.
		registerOwnedExportPath(result.outputPath);
		return {
			success: true,
			tempPath: result.outputPath,
			metrics: result.metrics,
		};
	} catch (error) {
		return {
			success: false,
			error: String(error),
		};
	}
}

/** Audio for exports: preparing it during encoding, then muxing it with the finished video. */
export function registerExportAudioMuxHandlers() {
	ipc.handle("native-video-export-prepare-audio", (_, sessionId: string, payload) =>
		prepareEditedAudio(sessionId, payload),
	);
	ipc.handle(
		"native-video-export-prepare-mux-audio",
		(_, sessionId: string, options?: NativeVideoExportFinishOptions) =>
			prepareMuxAudio(sessionId, options),
	);
	ipc.handle(
		"native-video-export-finish",
		(_, sessionId: string, options?: NativeVideoExportFinishOptions) =>
			finishNativeVideoExport(sessionId, options),
	);
	ipc.handle(
		"mux-exported-video-audio-from-path",
		(_, videoPath: string, options?: NativeVideoExportFinishOptions) =>
			muxExportedVideoAudioFromPath(videoPath, options),
	);
	ipc.handle(
		"mux-exported-video-audio",
		(_, videoData: ArrayBuffer, options?: NativeVideoExportFinishOptions) =>
			muxExportedVideoAudio(videoData, options),
	);
}
