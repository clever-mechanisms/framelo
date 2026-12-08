import fs from "node:fs/promises";
import path from "node:path";
import { getKeystrokesPathForVideo } from "../../../src/lib/keystrokes";
import * as ipc from "../../ipcCore/typedIpc";
import { getRecordingsDir, getTelemetryPathForVideo } from "../../ipcCore/utils";
import { findAudioMixTempPaths } from "../recording/audioMixTempFiles";
import { backgroundAudioMixer } from "../recording/backgroundAudioMix";
import { nativeCaptureLeftoverPaths } from "../recording/hudCrashRecovery";
import {
	assertRequestedMacAudioArtifacts,
	muxNativeMacRecordingWithAudio,
} from "../recording/macAudioCompanions";
import { nativeCaptureSession } from "../recording/nativeCaptureSession";
import {
	clearCaptureMarker,
	findUnfinishedRecordings,
	getCaptureFileState,
	getCaptureMarkerPath,
	readCaptureMarker,
	recoverUnfinishedRecording,
	remuxCaptureFile,
	type UnfinishedRecording,
} from "../recording/unfinishedRecordings";
import { validateRecordedVideo } from "../recording/videoValidation";

/**
 * The capture that is running now has a marker too, and so does a stopped recording
 * whose audio mix is still pending in this process (backgroundAudioMix.ts).
 */
function isRecordingInProgress(videoPath: string) {
	return (
		videoPath === nativeCaptureSession.targetPath || backgroundAudioMixer.isPending(videoPath)
	);
}

/**
 * A recording whose capture finished but whose background audio mix did not (a crash,
 * kill or quit while it ran, or an editor kept it open until then) is complete: its
 * video and both audio sidecars are final. Mix it again in the background, as after
 * Stop, instead of asking the user to recover it. When the files don't look like that
 * after all, this returns early or throws, and the recording is offered for recovery.
 */
async function resumeAudioMix(videoPath: string) {
	const marker = await readCaptureMarker(videoPath);
	if (!marker?.awaitingAudioMix || !marker.systemAudioFileName || !marker.microphoneFileName) {
		return;
	}
	// Not "complete": a published mix has its `moov` first (faststart), which the capture
	// check reads as fragmented. The flag already says the capture was finalized.
	if ((await getCaptureFileState(videoPath)) === "unreadable") return;
	const directory = path.dirname(videoPath);
	const systemAudioPath = path.join(directory, marker.systemAudioFileName);
	const microphonePath = path.join(directory, marker.microphoneFileName);
	// Throws when the microphone track (or all system audio) can't be decoded.
	const { nativeMacMix, systemSidecarDecodable } = await assertRequestedMacAudioArtifacts({
		videoPath,
		systemAudioPath,
		microphonePath,
	});
	// A staged mix from the previous run is not trusted: it is mixed again.
	for (const tempPath of await findAudioMixTempPaths(videoPath)) {
		await fs.rm(tempPath, { force: true });
	}
	if (nativeMacMix) {
		// The mix was put in place just before the crash; only the marker was left.
		await clearCaptureMarker(videoPath);
		return;
	}
	console.log(
		"[unfinished-recording] Mixing the audio of a finished recording again:",
		videoPath,
	);
	backgroundAudioMixer.reserve(videoPath).start({
		videoPath,
		systemAudioPath: systemSidecarDecodable ? systemAudioPath : videoPath,
		microphonePath,
	});
}

/**
 * Starts {@link resumeAudioMix} for every recording that only lacks its audio mix.
 * The rest are left for the recovery prompt.
 */
async function resumeAudioMixes() {
	const recordings = await findUnfinishedRecordings(
		await getRecordingsDir(),
		isRecordingInProgress,
	);
	for (const recording of recordings) {
		if (!recording.awaitingAudioMix) continue;
		try {
			await resumeAudioMix(recording.videoPath);
		} catch (error) {
			console.warn("[unfinished-recording] Could not mix the audio again:", error);
		}
	}
}

/**
 * Recordings whose capture was cut short by a crash, offered at launch (see
 * unfinishedRecordings.ts for how they are found and repaired).
 */
export function registerUnfinishedRecordingHandlers() {
	const recovering = new Set<string>();
	// Once per launch, before anything is listed: the scan below must not offer a
	// recording whose mix this restarts.
	const resumed = resumeAudioMixes().catch((error) => {
		console.warn("[unfinished-recording] Could not resume pending audio mixes:", error);
	});

	async function listUnfinished(): Promise<UnfinishedRecording[]> {
		await resumed;
		return findUnfinishedRecordings(await getRecordingsDir(), isRecordingInProgress);
	}

	/** Only a recording the scan found: the renderer cannot name any other file. */
	async function requireUnfinished(videoPath: unknown) {
		const entry = (await listUnfinished()).find(
			(candidate) => candidate.videoPath === videoPath,
		);
		if (!entry) throw new Error("This recording is no longer waiting for recovery.");
		return entry;
	}

	ipc.handle("list-unfinished-recordings", async () => {
		try {
			return { success: true, recordings: await listUnfinished() };
		} catch (error) {
			return { success: false, recordings: [], error: String(error) };
		}
	});

	ipc.handle("recover-unfinished-recording", async (_event, videoPath: unknown) => {
		try {
			const entry = await requireUnfinished(videoPath);
			if (recovering.has(entry.videoPath)) {
				throw new Error("This recording is already being recovered.");
			}
			recovering.add(entry.videoPath);
			try {
				const recovered = await recoverUnfinishedRecording(entry.videoPath, {
					remux: remuxCaptureFile,
					finalize: async (capture) => {
						// A mix staged before the crash or quit is not trusted: mix again.
						for (const tempPath of await findAudioMixTempPaths(capture.videoPath)) {
							await fs.rm(tempPath, { force: true });
						}
						if (capture.systemAudioPath && capture.microphonePath) {
							try {
								await muxNativeMacRecordingWithAudio(
									capture.videoPath,
									capture.systemAudioPath,
									capture.microphonePath,
								);
							} catch (error) {
								// The video keeps its inline audio and the editor still
								// finds the microphone sidecar next to it.
								console.warn("[unfinished-recording] Audio mix failed:", error);
							}
						}
						await validateRecordedVideo(capture.videoPath);
					},
				});
				return { success: true, path: recovered.videoPath };
			} finally {
				recovering.delete(entry.videoPath);
			}
		} catch (error) {
			console.error("[unfinished-recording] Recovery failed:", error);
			return {
				success: false,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	});

	ipc.handle("discard-unfinished-recording", async (_event, videoPath: unknown) => {
		try {
			const entry = await requireUnfinished(videoPath);
			if (recovering.has(entry.videoPath)) {
				throw new Error("This recording is being recovered.");
			}
			// The marker goes last: a recording whose delete failed stays listed.
			const files = [
				entry.videoPath,
				getTelemetryPathForVideo(entry.videoPath),
				getKeystrokesPathForVideo(entry.videoPath),
				...(await nativeCaptureLeftoverPaths(entry.videoPath)),
				getCaptureMarkerPath(entry.videoPath),
			];
			for (const filePath of files) {
				await fs.rm(filePath, { force: true });
			}
			return { success: true };
		} catch (error) {
			return {
				success: false,
				error: error instanceof Error ? error.message : String(error),
			};
		}
	});
}
