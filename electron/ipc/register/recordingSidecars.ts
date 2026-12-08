import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";
import * as ipc from "../../ipcCore/typedIpc";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import { rememberApprovedLocalReadPath } from "../project/manager";
import { writeAtomicAudioSidecar } from "../recording/atomicAudioSidecar";
import {
	getBrowserMicSidecarFilters,
	shouldKeepRecordingAudioSidecars,
} from "../recording/audioFilters";
import { getCompanionAudioFallbackInfo } from "../recording/companionAudio";
import { writeRecordingDiagnosticsSnapshot } from "../recording/diagnostics";
import {
	buildMicrophoneSidecarMetadata,
	type MicrophoneSidecarOptions,
} from "../recording/microphoneSidecarMetadata";

const execFileAsync = promisify(execFile);

/** Audio recorded next to a video: the browser microphone sidecar and the fallback tracks. */
export function registerRecordingSidecarHandlers() {
	ipc.handle("get-video-audio-fallback-paths", async (_event, videoPath: string) => {
		if (!videoPath) {
			return { success: true, paths: [], startDelayMsByPath: {} };
		}

		try {
			const { paths, startDelayMsByPath, silentPaths, embeddedMicrophone } =
				await getCompanionAudioFallbackInfo(videoPath);
			await Promise.all([
				rememberApprovedLocalReadPath(videoPath),
				...paths.map((fallbackPath) => rememberApprovedLocalReadPath(fallbackPath)),
			]);
			return {
				success: true,
				paths,
				startDelayMsByPath,
				...(silentPaths ? { silentPaths } : {}),
				...(embeddedMicrophone ? { embeddedMicrophone } : {}),
			};
		} catch (error) {
			console.error("Failed to resolve companion audio fallback paths:", error);
			return { success: false, paths: [], startDelayMsByPath: {}, error: String(error) };
		}
	});

	ipc.handle(
		"store-microphone-sidecar",
		async (
			_,
			audioData: ArrayBuffer,
			videoPath: string,
			options?: MicrophoneSidecarOptions,
		) => {
			const baseName = videoPath.replace(/\.[^.]+$/, "");
			const sidecarPath = `${baseName}.mic.wav`;
			const sourceWebmPath = `${baseName}.mic.source.webm`;
			const tempWebmPath = `${sourceWebmPath}.tmp`;

			try {
				await fs.writeFile(tempWebmPath, Buffer.from(audioData));
				const metadata = buildMicrophoneSidecarMetadata(options);
				await writeAtomicAudioSidecar(
					sidecarPath,
					(stagingPath) =>
						execFileAsync(
							getFfmpegBinaryPath(),
							[
								"-y",
								"-hide_banner",
								"-nostdin",
								"-nostats",
								"-i",
								tempWebmPath,
								"-vn",
								"-ac",
								"1",
								"-ar",
								"48000",
								"-af",
								[
									...getBrowserMicSidecarFilters(
										options?.browserMicrophoneProfile,
									),
									"aresample=async=1:first_pts=0",
								].join(","),
								"-c:a",
								"pcm_s16le",
								stagingPath,
							],
							{ timeout: 120000, maxBuffer: 10 * 1024 * 1024 },
						),
					metadata,
				);
				if (shouldKeepRecordingAudioSidecars()) {
					await fs.rename(tempWebmPath, sourceWebmPath).catch(async () => {
						await fs.copyFile(tempWebmPath, sourceWebmPath);
						await fs.rm(tempWebmPath, { force: true });
					});
				} else {
					await fs.rm(tempWebmPath, { force: true });
				}
				await writeRecordingDiagnosticsSnapshot(videoPath, {
					backend: "browser-store",
					phase: "mic-sidecar",
					outputPath: videoPath,
					microphonePath: sidecarPath,
					details: {
						sourceBytes: audioData.byteLength,
						sourceWebmPath: shouldKeepRecordingAudioSidecars() ? sourceWebmPath : null,
						metadata,
					},
				}).catch((diagnosticsError) => {
					console.warn(
						"Failed to write microphone sidecar diagnostics:",
						diagnosticsError,
					);
				});
				return { success: true, path: sidecarPath };
			} catch (error) {
				await fs.rm(tempWebmPath, { force: true }).catch(() => undefined);
				console.error("Failed to store microphone sidecar:", error);
				return { success: false, error: String(error) };
			}
		},
	);
}
