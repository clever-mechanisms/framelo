import path from "node:path";
import { BrowserWindow } from "electron";
import {
	ipcState,
	setCurrentProjectPath,
	setCurrentRecordingSession,
	setCurrentVideoPath,
} from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import { approveUserPath, normalizeVideoSourcePath } from "../../ipcCore/utils";
import { buildMediaUrl } from "../../mediaProtocol";
import { computeAudioPeaks } from "../ffmpeg/audioPeaks";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import {
	rememberApprovedLocalReadPath,
	replaceApprovedSessionLocalReadPaths,
	resolveApprovedLocalMediaPath,
} from "../project/manager";
import { persistRecordingSessionManifest, resolveRecordingSession } from "../project/session";

function normalizeRecordingTimeOffsetMs(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 0;
}

function normalizeBoolean(value: unknown, fallback = false): boolean {
	return typeof value === "boolean" ? value : fallback;
}

/**
 * The editor's current video and recording session, and the approved local media it reads
 * (media URLs and waveform peaks).
 */
export function registerEditorSessionHandlers() {
	ipc.handle(
		"set-current-video-path",
		async (
			_,
			path: string,
			options?: { preserveProjectPath?: boolean; hideOverlayCursorByDefault?: boolean },
		) => {
			setCurrentVideoPath(normalizeVideoSourcePath(path) ?? path);
			approveUserPath(ipcState.currentVideoPath);
			const resolvedSession = (await resolveRecordingSession(ipcState.currentVideoPath)) ?? {
				videoPath: ipcState.currentVideoPath!,
				webcamPath: null,
				timeOffsetMs: 0,
			};

			const nextSession = {
				...resolvedSession,
				hideOverlayCursorByDefault:
					normalizeBoolean(options?.hideOverlayCursorByDefault) ||
					normalizeBoolean(resolvedSession.hideOverlayCursorByDefault),
			};

			setCurrentRecordingSession(nextSession);
			await replaceApprovedSessionLocalReadPaths([
				resolvedSession.videoPath,
				resolvedSession.webcamPath,
			]);

			if (nextSession.webcamPath) {
				await persistRecordingSessionManifest(nextSession);
			}

			if (!options?.preserveProjectPath) {
				setCurrentProjectPath(null);
			}

			for (const window of BrowserWindow.getAllWindows()) {
				if (!window.isDestroyed()) {
					ipc.send(window.webContents, "recording-session-changed", nextSession);
				}
			}

			return { success: true, webcamPath: nextSession.webcamPath ?? null };
		},
	);

	ipc.handle(
		"set-current-recording-session",
		async (
			_,
			session: {
				videoPath: string;
				webcamPath?: string | null;
				timeOffsetMs?: number;
				hideOverlayCursorByDefault?: boolean;
			},
			options?: { preserveProjectPath?: boolean },
		) => {
			const normalizedVideoPath =
				normalizeVideoSourcePath(session.videoPath) ?? session.videoPath;
			setCurrentVideoPath(normalizedVideoPath);
			setCurrentRecordingSession({
				videoPath: normalizedVideoPath,
				webcamPath: normalizeVideoSourcePath(session.webcamPath ?? null),
				timeOffsetMs: normalizeRecordingTimeOffsetMs(session.timeOffsetMs),
				hideOverlayCursorByDefault: normalizeBoolean(session.hideOverlayCursorByDefault),
			});
			await rememberApprovedLocalReadPath(ipcState.currentRecordingSession!.videoPath);
			await rememberApprovedLocalReadPath(ipcState.currentRecordingSession!.webcamPath);
			if (!options?.preserveProjectPath) {
				setCurrentProjectPath(null);
			}
			try {
				await persistRecordingSessionManifest(ipcState.currentRecordingSession!);
			} finally {
				// The in-memory session and late sidecars are ready even if saving the
				// webcam link fails. Notify the editor while preserving the save error.
				for (const window of BrowserWindow.getAllWindows()) {
					if (!window.isDestroyed()) {
						ipc.send(
							window.webContents,
							"recording-session-changed",
							ipcState.currentRecordingSession,
						);
					}
				}
			}

			return { success: true };
		},
	);

	ipc.handle("get-current-recording-session", () => {
		if (!ipcState.currentRecordingSession) {
			return { success: false };
		}

		return {
			success: true,
			session: ipcState.currentRecordingSession,
		};
	});

	ipc.handle("get-current-video-path", () => {
		return ipcState.currentVideoPath
			? { success: true, path: ipcState.currentVideoPath }
			: { success: false };
	});

	ipc.handle("get-local-media-url", async (_, filePath: string) => {
		if (!filePath) {
			return { success: false as const };
		}
		const resolved = await resolveApprovedLocalMediaPath(filePath);
		if (!resolved) {
			const normalized = path.resolve(filePath);
			console.warn(`[get-local-media-url] Blocked disallowed path: ${normalized}`);
			return { success: false as const };
		}
		return { success: true as const, url: buildMediaUrl(resolved) };
	});

	ipc.handle("get-audio-waveform-peaks", async (_, filePath: string) => {
		const resolved = filePath ? await resolveApprovedLocalMediaPath(filePath) : null;
		if (!resolved) {
			return { success: false as const, error: "Path is not approved for reading" };
		}
		try {
			const result = await computeAudioPeaks(getFfmpegBinaryPath(), resolved);
			return result
				? { success: true as const, ...result }
				: { success: true as const, peaks: null, durationMs: 0 };
		} catch (error) {
			return { success: false as const, error: String(error) };
		}
	});
}
