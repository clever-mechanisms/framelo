import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { CAPTURE_IN_PROGRESS_SUFFIX } from "../../ipcCore/constants";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";

const execFileAsync = promisify(execFile);

/**
 * Crash-safe macOS recordings.
 *
 * The capture helper writes every file with movie fragments (see
 * `crashSafeMovieFragmentInterval` in ScreenCaptureKitRecorder/WriterSettings.swift), so a recording
 * whose helper or app died still holds everything up to its last fragment. Main writes a
 * marker next to the video when a capture starts and removes it once the stop has
 * finalized the recording; a marker found later means the recording never finished.
 * Recovery remuxes the fragmented files into regular ones and finishes them the way a
 * stop would.
 */
// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/recording/src/recovery.rs, apps/desktop/src-tauri/src/recovery.rs

export type CaptureMarker = {
	version: 1;
	videoFileName: string;
	systemAudioFileName: string | null;
	microphoneFileName: string | null;
	webcamFileName: string | null;
	startedAt: number;
	/**
	 * Set once Stop has finalized the video and verified both audio sidecars: only the
	 * background system + microphone mix (backgroundAudioMix.ts) is still missing.
	 */
	awaitingAudioMix?: true;
};

export type UnfinishedRecording = {
	videoPath: string;
	startedAt: number;
	bytes: number;
	/** False when the file holds no complete fragment (it stopped within ~2 s of starting). */
	recoverable: boolean;
	/** The capture finished; only its audio mix was cut short (see {@link CaptureMarker}). */
	awaitingAudioMix: boolean;
};

/**
 * - `complete`: a regular file, nothing to do.
 * - `fragmented`: playable up to its last full fragment, remux before use.
 * - `unreadable`: no movie box at all; nothing can be recovered.
 */
export type CaptureFileState = "complete" | "fragmented" | "unreadable";

export function getCaptureMarkerPath(videoPath: string) {
	return path.join(
		path.dirname(videoPath),
		`${path.basename(videoPath, path.extname(videoPath))}${CAPTURE_IN_PROGRESS_SUFFIX}`,
	);
}

export async function writeCaptureMarker(capture: {
	videoPath: string;
	systemAudioPath?: string | null;
	microphonePath?: string | null;
	webcamPath?: string | null;
	startedAt?: number;
}) {
	const fileName = (filePath?: string | null) => (filePath ? path.basename(filePath) : null);
	const marker: CaptureMarker = {
		version: 1,
		videoFileName: path.basename(capture.videoPath),
		systemAudioFileName: fileName(capture.systemAudioPath),
		microphoneFileName: fileName(capture.microphonePath),
		webcamFileName: fileName(capture.webcamPath),
		startedAt: capture.startedAt ?? Date.now(),
	};
	await fs.writeFile(getCaptureMarkerPath(capture.videoPath), JSON.stringify(marker), "utf-8");
}

/**
 * Records in the marker that the capture itself is finished and only its audio mix is
 * pending. Written next to the marker and renamed over it, so a crash mid-write never
 * leaves a marker the launch scan can't parse (it would delete it).
 */
export async function markCaptureAwaitingAudioMix(videoPath: string) {
	const markerPath = getCaptureMarkerPath(videoPath);
	const marker = parseCaptureMarker(await fs.readFile(markerPath, "utf-8"));
	if (marker?.videoFileName !== path.basename(videoPath)) {
		throw new Error("The recording has no capture marker to update.");
	}
	const stagingPath = `${markerPath}.${randomUUID()}.tmp`;
	try {
		await fs.writeFile(
			stagingPath,
			JSON.stringify({ ...marker, awaitingAudioMix: true } satisfies CaptureMarker),
			"utf-8",
		);
		await fs.rename(stagingPath, markerPath);
	} finally {
		await fs.rm(stagingPath, { force: true }).catch(() => undefined);
	}
}

export async function clearCaptureMarker(videoPath: string) {
	await fs.rm(getCaptureMarkerPath(videoPath), { force: true });
}

/** A bare file name inside the marker's own folder, never a path that leaves it. */
function siblingName(value: unknown): string | null {
	return typeof value === "string" &&
		value.length > 0 &&
		value === path.basename(value) &&
		value !== "." &&
		value !== ".."
		? value
		: null;
}

export function parseCaptureMarker(content: string): CaptureMarker | null {
	let parsed: Partial<Record<keyof CaptureMarker, unknown>>;
	try {
		parsed = JSON.parse(content);
	} catch {
		return null;
	}
	const videoFileName = siblingName(parsed?.videoFileName);
	if (parsed?.version !== 1 || !videoFileName || !/\.(mp4|mov)$/i.test(videoFileName)) {
		return null;
	}
	return {
		version: 1,
		videoFileName,
		systemAudioFileName: siblingName(parsed.systemAudioFileName),
		microphoneFileName: siblingName(parsed.microphoneFileName),
		webcamFileName: siblingName(parsed.webcamFileName),
		startedAt:
			typeof parsed.startedAt === "number" && Number.isFinite(parsed.startedAt)
				? parsed.startedAt
				: 0,
		...(parsed.awaitingAudioMix === true ? { awaitingAudioMix: true as const } : {}),
	};
}

/**
 * Reads the top-level box types of an MP4/MOV/M4A file without loading it, and whether
 * the last box runs past the end of the file (a fragment cut off mid-write).
 */
export async function readTopLevelBoxes(
	filePath: string,
): Promise<{ types: string[]; truncated: boolean }> {
	const handle = await fs.open(filePath, "r");
	try {
		const { size: fileSize } = await handle.stat();
		const header = Buffer.alloc(16);
		const types: string[] = [];
		let offset = 0;
		while (offset + 8 <= fileSize) {
			const { bytesRead } = await handle.read(header, 0, 16, offset);
			let boxSize = header.readUInt32BE(0);
			const type = header.toString("latin1", 4, 8);
			let headerSize = 8;
			if (boxSize === 1) {
				if (bytesRead < 16) return { types, truncated: true };
				boxSize = Number(header.readBigUInt64BE(8));
				headerSize = 16;
			} else if (boxSize === 0) {
				boxSize = fileSize - offset;
			}
			if (boxSize < headerSize || offset + boxSize > fileSize) {
				return { types, truncated: true };
			}
			types.push(type);
			offset += boxSize;
		}
		return { types, truncated: offset < fileSize };
	} finally {
		await handle.close();
	}
}

/**
 * A finished capture ends with its `moov` (AVAssetWriter and ffmpeg without faststart
 * both write it last). An unfinished one has fragments (`moof`), media data after the
 * first fragment's `moov`, or a box cut off mid-write.
 */
export function classifyCaptureBoxes(boxes: {
	types: string[];
	truncated: boolean;
}): CaptureFileState {
	const lastMovie = boxes.types.lastIndexOf("moov");
	if (lastMovie < 0) return "unreadable";
	return boxes.truncated ||
		boxes.types.includes("moof") ||
		boxes.types.includes("mdat", lastMovie)
		? "fragmented"
		: "complete";
}

export async function getCaptureFileState(filePath: string): Promise<CaptureFileState> {
	try {
		return classifyCaptureBoxes(await readTopLevelBoxes(filePath));
	} catch {
		return "unreadable";
	}
}

async function nonEmptyFileSize(filePath: string): Promise<number | null> {
	try {
		const stat = await fs.stat(filePath);
		return stat.isFile() && stat.size > 0 ? stat.size : null;
	} catch {
		return null;
	}
}

async function readMarker(markerPath: string) {
	try {
		return parseCaptureMarker(await fs.readFile(markerPath, "utf-8"));
	} catch {
		return null;
	}
}

/** The marker written for `videoPath`, or null when it has none (or an unreadable one). */
export async function readCaptureMarker(videoPath: string) {
	const marker = await readMarker(getCaptureMarkerPath(videoPath));
	return marker?.videoFileName === path.basename(videoPath) ? marker : null;
}

/**
 * Lists the recordings in `recordingsDir` whose capture never finished. Markers whose
 * video is missing or empty (a start that failed, a file already deleted) are removed.
 */
export async function findUnfinishedRecordings(
	recordingsDir: string,
	isActiveCapture: (videoPath: string) => boolean = () => false,
): Promise<UnfinishedRecording[]> {
	let names: string[];
	try {
		names = await fs.readdir(recordingsDir);
	} catch {
		return [];
	}
	const found: UnfinishedRecording[] = [];
	for (const name of names) {
		if (!name.endsWith(CAPTURE_IN_PROGRESS_SUFFIX)) continue;
		const markerPath = path.join(recordingsDir, name);
		const marker = await readMarker(markerPath);
		const videoPath = marker ? path.join(recordingsDir, marker.videoFileName) : null;
		if (videoPath && isActiveCapture(videoPath)) continue;
		// Only the marker written for this video's own name counts.
		const bytes =
			videoPath && getCaptureMarkerPath(videoPath) === markerPath
				? await nonEmptyFileSize(videoPath)
				: null;
		if (!marker || !videoPath || bytes === null) {
			await fs.rm(markerPath, { force: true }).catch(() => undefined);
			continue;
		}
		found.push({
			videoPath,
			startedAt: marker.startedAt,
			bytes,
			recoverable: (await getCaptureFileState(videoPath)) !== "unreadable",
			awaitingAudioMix: marker.awaitingAudioMix === true,
		});
	}
	return found.sort((a, b) => b.startedAt - a.startedAt);
}

export type RemuxCaptureFile = (input: string, output: string, format: string) => Promise<void>;

const CAPTURE_MUXERS = new Map([
	[".m4a", "ipod"],
	[".mov", "mov"],
]);

/** ffmpeg's muxer name for a capture file, so staging files can keep a neutral extension. */
export function captureMuxerFor(filePath: string) {
	return CAPTURE_MUXERS.get(path.extname(filePath).toLowerCase()) ?? "mp4";
}

/**
 * Copies every stream into a regular (unfragmented) file with the bundled ffmpeg. No
 * faststart: the `moov` stays last, as {@link classifyCaptureBoxes} expects of a
 * finished file. A truncated last fragment is dropped.
 */
export const remuxCaptureFile: RemuxCaptureFile = async (input, output, format) => {
	await execFileAsync(
		getFfmpegBinaryPath(),
		[
			"-v",
			"error",
			"-nostdin",
			"-y",
			"-i",
			input,
			"-map",
			"0",
			"-c",
			"copy",
			"-f",
			format,
			output,
		],
		{ timeout: 10 * 60 * 1000, maxBuffer: 10 * 1024 * 1024 },
	);
};

/**
 * Rewrites a fragmented capture file as a regular one in place. Returns the file's state
 * before the repair; an unreadable file is left untouched.
 */
export async function repairCaptureFile(
	filePath: string,
	remux: RemuxCaptureFile,
): Promise<CaptureFileState> {
	const state = await getCaptureFileState(filePath);
	if (state !== "fragmented") return state;
	const stagingPath = `${filePath}.recovering-${randomUUID()}`;
	try {
		await remux(filePath, stagingPath, captureMuxerFor(filePath));
		if ((await getCaptureFileState(stagingPath)) !== "complete") {
			throw new Error(`Remuxing ${path.basename(filePath)} did not produce a complete file`);
		}
		// Same folder: the rename replaces the fragmented file atomically.
		await fs.rename(stagingPath, filePath);
	} finally {
		await fs.rm(stagingPath, { force: true }).catch(() => undefined);
	}
	return state;
}

export type RecoverUnfinishedDeps = {
	remux: RemuxCaptureFile;
	/**
	 * Finishes the repaired files the way a stop does (mixes the microphone sidecar in,
	 * validates the video). Gets only the audio sidecars that survived.
	 */
	finalize: (capture: {
		videoPath: string;
		systemAudioPath: string | null;
		microphonePath: string | null;
	}) => Promise<void>;
};

/**
 * Repairs every file of an unfinished recording and finishes it, then removes its
 * marker. A sidecar that can't be read is set aside (kept for manual recovery) so the
 * editor does not pick it up; an unreadable video fails the recovery.
 */
export async function recoverUnfinishedRecording(
	videoPath: string,
	deps: RecoverUnfinishedDeps,
): Promise<{ videoPath: string; webcamPath: string | null }> {
	const markerPath = getCaptureMarkerPath(videoPath);
	const marker = await readMarker(markerPath);
	if (marker?.videoFileName !== path.basename(videoPath)) {
		throw new Error("This recording has no unfinished capture to recover.");
	}
	const dir = path.dirname(videoPath);
	const sibling = (name: string | null) => (name ? path.join(dir, name) : null);

	if ((await nonEmptyFileSize(videoPath)) === null) {
		throw new Error("The unfinished recording's video file is missing.");
	}
	if ((await repairCaptureFile(videoPath, deps.remux)) === "unreadable") {
		throw new Error(
			"The recording stopped before any of it was saved, so it can't be recovered.",
		);
	}

	const usable = async (filePath: string | null) => {
		if (!filePath || (await nonEmptyFileSize(filePath)) === null) return null;
		try {
			if ((await repairCaptureFile(filePath, deps.remux)) !== "unreadable") return filePath;
		} catch (error) {
			console.warn(`[unfinished-recording] Could not repair ${filePath}:`, error);
		}
		const preservedPath = `${filePath}.unusable-${randomUUID()}`;
		await fs.rename(filePath, preservedPath).catch(() => undefined);
		return null;
	};
	const systemAudioPath = await usable(sibling(marker.systemAudioFileName));
	const microphonePath = await usable(sibling(marker.microphoneFileName));
	const webcamPath = await usable(sibling(marker.webcamFileName));

	await deps.finalize({ videoPath, systemAudioPath, microphonePath });
	await fs.rm(markerPath, { force: true });
	return { videoPath, webcamPath };
}
