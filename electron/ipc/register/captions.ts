import fs from "node:fs/promises";
import path from "node:path";
import { dialog } from "electron";
import type { WhisperModelDeleteTarget, WhisperModelId } from "../../../shared/ipc/types";
import { PROJECT_FILE_EXTENSIONS } from "../../ipcCore/constants";
import { setCurrentProjectPath } from "../../ipcCore/state";
import * as ipc from "../../ipcCore/typedIpc";
import { approveUserPath, getRecordingsDir } from "../../ipcCore/utils";
import { generateAutoCaptionsFromVideo } from "../captions/generate";
import { parseSubtitleCues } from "../captions/parser";
import { detectRecordingSilences, type RecordingAudioSource } from "../captions/recordingSilences";
import {
	cancelWhisperModelDownload,
	deleteWhisperModel,
	downloadWhisperModel,
	getWhisperModelsStatus,
} from "../captions/whisper";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import {
	hasProjectFileExtension,
	loadProjectFromPath,
	resolveApprovedLocalMediaPath,
} from "../project/manager";
import { parseCaptionSidecarPayload, serializeSrt, serializeVtt } from "./exportCaptionSidecars";

const VIDEO_FILE_EXTENSIONS = ["webm", "mp4", "mov", "avi", "mkv"];

type OpenVideoFilePickerOptions = {
	includeProjects?: boolean;
};

type FileDialogFilter = { name: string; extensions: string[] };

/** Shows a one-file open dialog (with an All Files filter last); the picked path, or null. */
async function showOpenFileDialog(options: {
	title: string;
	defaultPath?: string;
	filters: FileDialogFilter[];
}): Promise<string | null> {
	const result = await dialog.showOpenDialog({
		...options,
		filters: [...options.filters, { name: "All Files", extensions: ["*"] }],
		properties: ["openFile"],
	});
	return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
}

/** Handler for a one-file-type picker channel: the picked path is approved for reading. */
function pathPickerHandler(
	title: string,
	filter: FileDialogFilter,
	failure: { log: string; message?: string },
) {
	return async () => {
		try {
			const selectedPath = await showOpenFileDialog({ title, filters: [filter] });
			if (selectedPath === null) {
				return { success: false, canceled: true };
			}

			approveUserPath(selectedPath);
			return { success: true, path: selectedPath };
		} catch (error) {
			console.error(`${failure.log}:`, error);
			return {
				success: false,
				...(failure.message ? { message: failure.message } : {}),
				error: String(error),
			};
		}
	};
}

export function registerCaptionHandlers() {
	registerFilePickerHandlers();
	registerWhisperModelHandlers();
	registerCaptionGenerationHandlers();
	registerCaptionFileHandlers();
}

/** Open dialogs for media, projects and Whisper files; each picked path is approved for reading. */
function registerFilePickerHandlers() {
	ipc.handle("open-video-file-picker", async (_, options?: OpenVideoFilePickerOptions) => {
		try {
			const includeProjects = Boolean(options?.includeProjects);
			const recordingsDir = await getRecordingsDir();
			const selectedPath = await showOpenFileDialog({
				title: includeProjects ? "Import Media or Framelo Project" : "Select Video File",
				defaultPath: recordingsDir,
				filters: [
					...(includeProjects
						? [
								{
									name: "Media or Framelo Projects",
									extensions: [
										...VIDEO_FILE_EXTENSIONS,
										...PROJECT_FILE_EXTENSIONS,
									],
								},
							]
						: []),
					{ name: "Video Files", extensions: VIDEO_FILE_EXTENSIONS },
					...(includeProjects
						? [{ name: "Framelo Projects", extensions: [...PROJECT_FILE_EXTENSIONS] }]
						: []),
				],
			});

			if (selectedPath === null) {
				return { success: false, canceled: true };
			}

			if (includeProjects && hasProjectFileExtension(selectedPath)) {
				const projectResult = await loadProjectFromPath(selectedPath);
				return projectResult.success
					? { ...projectResult, kind: "project" as const }
					: projectResult;
			}

			approveUserPath(selectedPath);
			setCurrentProjectPath(null);
			return {
				success: true,
				kind: "media" as const,
				path: selectedPath,
				extension: path.extname(selectedPath).replace(/^\./, "").toLowerCase(),
			};
		} catch (error) {
			console.error("Failed to open file picker:", error);
			return {
				success: false,
				message: "Failed to open file picker",
				error: String(error),
			};
		}
	});

	ipc.handle(
		"open-audio-file-picker",
		pathPickerHandler(
			"Select Audio File",
			{ name: "Audio Files", extensions: ["mp3", "wav", "aac", "m4a", "flac", "ogg"] },
			{
				log: "Failed to open audio file picker",
				message: "Failed to open audio file picker",
			},
		),
	);
	ipc.handle(
		"open-whisper-executable-picker",
		pathPickerHandler(
			"Select Whisper Executable",
			{ name: "Executables", extensions: ["*"] },
			{ log: "Failed to open Whisper executable picker" },
		),
	);
	ipc.handle(
		"open-whisper-model-picker",
		pathPickerHandler(
			"Select Whisper Model",
			{ name: "Whisper Models", extensions: ["bin"] },
			{ log: "Failed to open Whisper model picker" },
		),
	);
}

function isTargetModelPresent(
	status: Awaited<ReturnType<typeof getWhisperModelsStatus>>,
	target: WhisperModelDeleteTarget,
): boolean {
	if (target === "legacy-small") {
		return Boolean(status.legacySmallModel?.exists);
	}
	return Boolean(status.models?.find((model) => model.id === target)?.exists);
}

/** Status, download, cancellation and removal of managed Whisper models. */
function registerWhisperModelHandlers() {
	ipc.handle("get-whisper-small-model-status", async () => {
		try {
			return await getWhisperModelsStatus();
		} catch (error) {
			return { success: false, exists: false, path: null, error: String(error) };
		}
	});

	ipc.handle("download-whisper-small-model", async (event, modelId?: WhisperModelId) => {
		try {
			const result = await downloadWhisperModel(event.sender, modelId);
			if (result.canceled) {
				return { success: false, modelId, canceled: true };
			}
			return {
				success: true,
				modelId,
				path: result.path,
				...(result.alreadyDownloaded ? { alreadyDownloaded: true } : {}),
			};
		} catch (error) {
			console.error("Failed to download Whisper model:", error);
			return { success: false, modelId, error: String(error) };
		}
	});

	ipc.handle("cancel-whisper-model-download", async (_event, modelId?: WhisperModelId) => {
		try {
			cancelWhisperModelDownload(modelId);
			return { success: true };
		} catch (error) {
			console.error("Failed to cancel Whisper model download:", error);
			return { success: false, error: String(error) };
		}
	});

	ipc.handle("delete-whisper-small-model", async (_event, target: WhisperModelDeleteTarget) => {
		try {
			await deleteWhisperModel(target);
			return { success: true };
		} catch (error) {
			console.error("Failed to delete Whisper model:", error);
			if (!isTargetModelPresent(await getWhisperModelsStatus(), target)) {
				return { success: true };
			}
			return { success: false, error: String(error) };
		}
	});
}

/** Auto captions and silence detection over a recording's audio. */
/**
 * The renderer's audio sources for silence detection, resolved to approved paths with a
 * non-negative start delay. Entries without a path are skipped; null when any path is not
 * approved for reading.
 */
async function resolveSilenceDetectionSources(
	rawSources: unknown,
): Promise<RecordingAudioSource[] | null> {
	const sources: RecordingAudioSource[] = [];
	for (const source of Array.isArray(rawSources) ? rawSources : []) {
		if (typeof source?.path !== "string" || !source.path) continue;
		const resolved = await resolveApprovedLocalMediaPath(source.path);
		if (!resolved) return null;
		const delay = Number(source.startDelayMs);
		sources.push({
			path: resolved,
			startDelayMs: Number.isFinite(delay) && delay > 0 ? delay : 0,
		});
	}
	return sources;
}

function registerCaptionGenerationHandlers() {
	ipc.handle(
		"generate-auto-captions",
		async (
			_,
			options: {
				videoPath: string;
				whisperExecutablePath?: string;
				whisperModelPath: string;
				language?: string;
				prompt?: string;
			},
		) => {
			try {
				const result = await generateAutoCaptionsFromVideo(options);
				return {
					success: true,
					cues: result.cues,
					message:
						result.audioSourceLabel === "recording"
							? `Generated ${result.cues.length} caption cues.`
							: `Generated ${result.cues.length} caption cues from the ${result.audioSourceLabel}.`,
				};
			} catch (error) {
				console.error("Failed to generate auto captions:", error);
				return {
					success: false,
					error: String(error),
					message:
						error instanceof Error ? error.message : "Failed to generate auto captions",
				};
			}
		},
	);

	// Silences of the recording's audible mix, for "Remove silences" (video time, ms).
	ipc.handle(
		"detect-recording-silences",
		async (
			_,
			options: {
				sources: RecordingAudioSource[];
				videoDurationMs?: number | null;
				noiseDb?: number;
			},
		) => {
			try {
				const sources = await resolveSilenceDetectionSources(options?.sources);
				if (!sources) {
					return { success: false as const, error: "Path is not approved for reading" };
				}
				const result = await detectRecordingSilences(
					getFfmpegBinaryPath(),
					sources,
					options?.videoDurationMs ?? null,
					// Clamped to -60…-20 dB by detectSourceSilences.
					{ noiseDb: options?.noiseDb },
				);
				return { success: true as const, ...result };
			} catch (error) {
				console.error("Failed to detect recording silences:", error);
				return { success: false as const, error: String(error) };
			}
		},
	);
}

function sanitizeSubtitleBaseName(suggestedName?: string): string {
	const cleaned = (suggestedName ?? "")
		.replace(/\.(?:srt|vtt|mp4|mov|webm|mkv|avi)$/i, "")
		.replaceAll(/[<>:"/\\|?*]+/g, "-")
		.trim();
	return cleaned || "captions";
}

/** Standalone `.srt` / `.vtt` subtitle import and export dialogs. */
function registerCaptionFileHandlers() {
	ipc.handle("import-captions-file", async () => {
		try {
			const selectedPath = await showOpenFileDialog({
				title: "Import Subtitles",
				filters: [{ name: "Subtitles (.srt, .vtt)", extensions: ["srt", "vtt"] }],
			});
			if (selectedPath === null) {
				return { success: false, canceled: true };
			}

			const content = await fs.readFile(selectedPath, "utf8");
			const cues = parseSubtitleCues(content);
			if (cues.length === 0) {
				return {
					success: false,
					error: "No valid subtitle cues were found in the selected file.",
				};
			}

			return { success: true, path: selectedPath, cues };
		} catch (error) {
			console.error("Failed to import captions file:", error);
			return { success: false, error: String(error) };
		}
	});

	ipc.handle("export-captions-file", async (_event, options) => {
		try {
			const requestedFormat = options?.format === "vtt" ? "vtt" : "srt";
			const payload = parseCaptionSidecarPayload({
				format: requestedFormat,
				cues: options?.cues,
			});
			if (!payload) {
				return { success: false, error: "No captions are available to export." };
			}

			const baseName = sanitizeSubtitleBaseName(options?.suggestedName);
			const srtFilter = { name: "SubRip Subtitles (.srt)", extensions: ["srt"] };
			const vttFilter = { name: "WebVTT Subtitles (.vtt)", extensions: ["vtt"] };
			const filters =
				requestedFormat === "vtt" ? [vttFilter, srtFilter] : [srtFilter, vttFilter];

			const saveResult = await dialog.showSaveDialog({
				title: "Export Subtitles",
				defaultPath: `${baseName}.${requestedFormat}`,
				filters,
			});
			if (saveResult.canceled || !saveResult.filePath) {
				return { success: false, canceled: true };
			}

			const filePath = saveResult.filePath;
			const format: "srt" | "vtt" =
				path.extname(filePath).toLowerCase() === ".vtt" ? "vtt" : "srt";
			const serialized =
				format === "vtt" ? serializeVtt(payload.cues) : serializeSrt(payload.cues);
			await fs.writeFile(filePath, serialized, "utf8");
			return { success: true, path: filePath, format };
		} catch (error) {
			console.error("Failed to export captions file:", error);
			return { success: false, error: String(error) };
		}
	});
}
