import { execFile, spawn } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { app } from "electron";
import { ipcState, setCachedNativeVideoEncoder } from "../../ipcCore/state";
import {
	buildNativeVideoExportArgs,
	getNativeVideoInputByteSize,
	type NativeExportEncodingMode,
	PREFERRED_NATIVE_VIDEO_ENCODERS,
	parseAvailableFfmpegEncoders,
} from "../nativeVideoExport";
import { createTempFileToken, removeTemporaryExportFile } from "./exportFiles";

const execFileAsync = promisify(execFile);

export function isHardwareAcceleratedVideoEncoder(encoderName: string) {
	return /videotoolbox/i.test(encoderName);
}

async function getAvailableNativeVideoEncoders(ffmpegPath: string) {
	const { stdout } = await execFileAsync(ffmpegPath, ["-hide_banner", "-encoders"], {
		timeout: 15000,
		maxBuffer: 20 * 1024 * 1024,
	});

	return parseAvailableFfmpegEncoders(stdout);
}

/** Encodes one tiny frame with the encoder to check that it works on this machine. */
async function probeNativeVideoEncoder(
	ffmpegPath: string,
	encoderName: string,
	encodingMode: NativeExportEncodingMode,
) {
	const outputPath = path.join(
		app.getPath("temp"),
		`framelo-export-probe-${Date.now()}-${createTempFileToken()}.mp4`,
	);
	const args = buildNativeVideoExportArgs(
		encoderName,
		{
			width: 64,
			height: 64,
			frameRate: 1,
			bitrate: 1_500_000,
			encodingMode,
		},
		outputPath,
	);

	return new Promise<boolean>((resolve) => {
		const process = spawn(ffmpegPath, args, {
			stdio: ["pipe", "ignore", "pipe"],
		});
		let stderrOutput = "";
		const timeout = setTimeout(() => {
			try {
				process.kill("SIGKILL");
			} catch {
				// ignore
			}
			resolve(false);
		}, 15000);

		process.stderr.on("data", (chunk: Buffer) => {
			stderrOutput += chunk.toString();
		});

		process.on("close", (code) => {
			clearTimeout(timeout);
			void removeTemporaryExportFile(outputPath);
			if (code !== 0 && stderrOutput.trim().length > 0) {
				console.warn(
					`[native-export] Encoder probe failed for ${encoderName}:`,
					stderrOutput.trim(),
				);
			}
			resolve(code === 0);
		});

		process.stdin.end(Buffer.alloc(getNativeVideoInputByteSize(64, 64), 0));
	});
}

function getCachedNativeVideoEncoder(ffmpegPath: string, encodingMode: NativeExportEncodingMode) {
	const cached = ipcState.cachedNativeVideoEncoder;
	return cached?.ffmpegPath === ffmpegPath && cached.encodingMode === encodingMode
		? cached.encoderName
		: null;
}

/** The first preferred encoder FFmpeg offers that works here, cached per FFmpeg binary and mode. */
export async function resolveNativeVideoEncoder(
	ffmpegPath: string,
	encodingMode: NativeExportEncodingMode,
) {
	const cachedEncoder = getCachedNativeVideoEncoder(ffmpegPath, encodingMode);
	if (cachedEncoder) {
		return cachedEncoder;
	}

	const availableEncoders = await getAvailableNativeVideoEncoders(ffmpegPath);
	const candidates = PREFERRED_NATIVE_VIDEO_ENCODERS.filter((name) =>
		availableEncoders.has(name),
	);
	for (const encoderName of candidates) {
		if (await probeNativeVideoEncoder(ffmpegPath, encoderName, encodingMode)) {
			setCachedNativeVideoEncoder({ ffmpegPath, encodingMode, encoderName });
			return encoderName;
		}
	}

	throw new Error("No usable FFmpeg encoder was available for native export");
}
