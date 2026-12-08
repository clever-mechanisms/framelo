import fs from "node:fs/promises";
import path from "node:path";
import {
	type CleanMicTrackResponse,
	type MicNoiseRemovalLevel,
	normalizeMicNoiseRemoval,
} from "../../../src/lib/voiceCleanup";
import { USER_DATA_PATH } from "../../appPaths";
import * as ipc from "../../ipcCore/typedIpc";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import { cleanMicTrack, isVoiceCleanupAbort } from "../ffmpeg/voiceCleanup";
import { rememberApprovedLocalReadPath, resolveApprovedLocalMediaPath } from "../project/manager";
import { hasInlineMicrophoneAudio } from "../recording/inlineAudioSource";

/** Cleaned mic copies; regenerated on demand, so the OS or the user may delete them anytime. */
const VOICE_CLEANUP_CACHE_DIR = path.join(USER_DATA_PATH, "voice-cleanup");

/**
 * One job per mic file: asking again for the same level of the same file state joins the running
 * job; another level, or a file that changed since (a sidecar finalized after the editor opened),
 * stops it.
 */
const activeJobs = new Map<
	string,
	{
		level: string;
		fileState: string;
		controller: AbortController;
		result: Promise<CleanMicTrackResponse>;
	}
>();

async function runJob(
	sender: Electron.WebContents,
	requestedPath: string,
	resolved: string,
	level: Exclude<MicNoiseRemovalLevel, "off">,
	ffmpegPath: string,
	signal: AbortSignal,
): Promise<CleanMicTrackResponse> {
	let lastSent = -1;
	try {
		const result = await cleanMicTrack({
			ffmpegPath,
			sourcePath: resolved,
			level,
			cacheDir: VOICE_CLEANUP_CACHE_DIR,
			// A native recording without system audio: its own track is the mic.
			recordingTrack: await hasInlineMicrophoneAudio(resolved),
			signal,
			onProgress: (progress) => {
				const rounded = Math.round(progress * 100);
				if (rounded === lastSent || sender.isDestroyed()) return;
				lastSent = rounded;
				ipc.send(sender, "voice-cleanup-progress", {
					sourcePath: requestedPath,
					level,
					progress: rounded / 100,
				});
			},
		});
		if (result.status === "ready") await rememberApprovedLocalReadPath(result.path);
		return result;
	} catch (error) {
		if (isVoiceCleanupAbort(error)) return { status: "cancelled" };
		console.error("[voice-cleanup] Failed to clean the mic track:", error);
		return { status: "error", error: String(error) };
	}
}

/** The requested level and path, or null when cleanup is off or no path was given. */
function parseCleanMicTrackRequest(request: { sourcePath?: unknown; level?: unknown }) {
	const level = normalizeMicNoiseRemoval(request?.level);
	const sourcePath = typeof request?.sourcePath === "string" ? request.sourcePath : "";
	return level === "off" || !sourcePath ? null : { level, sourcePath };
}

/** Size and modification time, so a file that changed since the last request starts a new job. */
async function readFileState(filePath: string) {
	const stat = await fs.stat(filePath).catch(() => null);
	return stat ? `${stat.size}:${stat.mtimeMs}` : "";
}

/** Joins the running job for the same level and file state, or replaces it with a new one. */
async function startOrJoinJob(
	sender: Electron.WebContents,
	sourcePath: string,
	resolved: string,
	level: Exclude<MicNoiseRemovalLevel, "off">,
	ffmpegPath: string,
) {
	const fileState = await readFileState(resolved);
	const previous = activeJobs.get(resolved);
	if (previous?.level === level && previous.fileState === fileState) return previous.result;
	previous?.controller.abort();
	const controller = new AbortController();
	const result = runJob(
		sender,
		sourcePath,
		resolved,
		level,
		ffmpegPath,
		controller.signal,
	).finally(() => {
		if (activeJobs.get(resolved)?.controller === controller) activeJobs.delete(resolved);
	});
	activeJobs.set(resolved, { level, fileState, controller, result });
	return result;
}

export function registerVoiceCleanupHandlers() {
	ipc.handle(
		"clean-mic-track",
		async (
			event,
			request: { sourcePath?: unknown; level?: unknown },
		): Promise<CleanMicTrackResponse> => {
			const parsed = parseCleanMicTrackRequest(request);
			if (!parsed) return { status: "off" };
			// Only files the editor already opened (the recording and its sidecars) can be read.
			const resolved = await resolveApprovedLocalMediaPath(parsed.sourcePath);
			if (!resolved) return { status: "error", error: "Path is not approved for reading" };

			let ffmpegPath: string;
			try {
				ffmpegPath = getFfmpegBinaryPath();
			} catch (error) {
				return { status: "unsupported", reason: String(error) };
			}
			return startOrJoinJob(
				event.sender,
				parsed.sourcePath,
				resolved,
				parsed.level,
				ffmpegPath,
			);
		},
	);
}
