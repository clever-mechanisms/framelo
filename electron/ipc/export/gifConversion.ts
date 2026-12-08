import fs from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import * as ipc from "../../ipcCore/typedIpc";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import { probeNativeVideoMetadata } from "../ffmpeg/metadata";
import { isOwnedExportPath, registerOwnedExportPath, releaseOwnedExportPath } from "./exportStream";
import { isSupportedGifFrameRate, transcodeMp4ToGif } from "./gifTranscode";

const GIF_PROGRESS_CHANNEL = "export-gif-progress";
const EXPORT_SESSION_DIR_PREFIX = "framelo-export-";
const JOB_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

const runningJobs = new Map<string, AbortController>();

export type GifConversionResult =
	| { success: true; tempPath: string }
	| { success: false; canceled?: boolean; error: string };

/**
 * Turns an app-owned MP4 export temp into an app-owned GIF temp. The MP4 is an intermediate
 * and is removed whatever the outcome; the GIF then goes through the normal
 * finalize-exported-video / discard-exported-temp handlers.
 */
export function registerGifExportHandlers({
	isTempPathSafe,
}: {
	isTempPathSafe: (tempPath: string) => boolean;
}) {
	ipc.handle(
		"export-convert-to-gif",
		async (
			event,
			payload: { jobId?: unknown; tempPath?: unknown; frameRate?: unknown },
		): Promise<GifConversionResult> => {
			const { jobId, tempPath, frameRate } = payload ?? {};
			if (
				typeof jobId !== "string" ||
				!JOB_ID_PATTERN.test(jobId) ||
				typeof tempPath !== "string" ||
				!isSupportedGifFrameRate(frameRate)
			) {
				return { success: false, error: "Invalid GIF conversion request" };
			}
			if (!isTempPathSafe(tempPath) || !isOwnedExportPath(tempPath)) {
				return { success: false, error: "Temp path is not an app-managed export temp" };
			}

			const controller = new AbortController();
			runningJobs.get(jobId)?.abort();
			runningJobs.set(jobId, controller);
			// A closed editor window can no longer cancel or save, so stop FFmpeg with it.
			const abortOnDestroyed = () => controller.abort();
			event.sender.once("destroyed", abortOnDestroyed);
			let outputDir: string | null = null;
			try {
				outputDir = await fs.mkdtemp(
					path.join(app.getPath("temp"), EXPORT_SESSION_DIR_PREFIX),
				);
				const outputPath = path.join(outputDir, `${path.parse(tempPath).name}.gif`);
				const palettePath = path.join(outputDir, "palette.png");
				const ffmpegPath = getFfmpegBinaryPath();
				const { duration } = await probeNativeVideoMetadata(
					ffmpegPath,
					tempPath,
					controller.signal,
				);
				await transcodeMp4ToGif({
					ffmpegPath,
					inputPath: tempPath,
					palettePath,
					outputPath,
					frameRate,
					durationSec: duration,
					signal: controller.signal,
					onProgress: (progress) => {
						if (!event.sender.isDestroyed()) {
							ipc.send(event.sender, GIF_PROGRESS_CHANNEL, { jobId, progress });
						}
					},
				});
				await fs.rm(palettePath, { force: true });
				registerOwnedExportPath(outputPath);
				return { success: true, tempPath: outputPath };
			} catch (error) {
				if (outputDir) {
					await fs.rm(outputDir, { recursive: true, force: true }).catch(() => undefined);
				}
				if (controller.signal.aborted) {
					return { success: false, canceled: true, error: "GIF conversion canceled" };
				}
				console.error("[export] GIF conversion failed:", error);
				return {
					success: false,
					error: error instanceof Error ? error.message : String(error),
				};
			} finally {
				event.sender.removeListener("destroyed", abortOnDestroyed);
				if (runningJobs.get(jobId) === controller) runningJobs.delete(jobId);
				await fs.rm(tempPath, { force: true }).catch(() => undefined);
				releaseOwnedExportPath(tempPath);
				// Blob renders stream into their own session folder; drop it once it is empty.
				const inputDir = path.dirname(tempPath);
				if (path.basename(inputDir).startsWith(EXPORT_SESSION_DIR_PREFIX)) {
					await fs.rmdir(inputDir).catch(() => undefined);
				}
			}
		},
	);

	ipc.handle("export-convert-to-gif-cancel", async (_event, jobId: unknown) => {
		if (typeof jobId === "string") runningJobs.get(jobId)?.abort();
		return { success: true };
	});
}
