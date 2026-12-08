import { execFile } from "node:child_process";
import fs, { type FileHandle } from "node:fs/promises";
import { promisify } from "node:util";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import { parseFfmpegDurationSeconds } from "./mediaProbe";

/** Whether a recorded video file is complete and playable: its movie header, or a decoded frame. */

const execFileAsync = promisify(execFile);
const MIN_VALID_RECORDED_VIDEO_BYTES = 1024;
const MAX_MOVIE_BOX_BYTES = 256 * 1024 * 1024;

/**
 * Reads the MP4 box header at `offset` into `header`: its type, total size and header
 * size. Null when the header is truncated or the box runs past the end of the file.
 */
async function readBoxHeader(
	handle: FileHandle,
	header: Buffer,
	offset: number,
	fileSize: number,
): Promise<{ type: string; boxSize: number; headerSize: number } | null> {
	const { bytesRead } = await handle.read(header, 0, 16, offset);
	if (bytesRead < 8) return null;
	let boxSize = header.readUInt32BE(0);
	const type = header.toString("latin1", 4, 8);
	let headerSize = 8;
	if (boxSize === 1) {
		if (bytesRead < 16) return null;
		boxSize = Number(header.readBigUInt64BE(8));
		headerSize = 16;
	} else if (boxSize === 0) {
		boxSize = fileSize - offset;
	}
	if (boxSize < headerSize || offset + boxSize > fileSize) return null;
	return { type, boxSize, headerSize };
}

/**
 * Reads an MP4/MOV movie header without decoding anything: the duration from `mvhd`
 * and whether a video handler is present. Returns null for anything it cannot vouch
 * for, such as a truncated file whose `moov` box was never written.
 */
export async function readMovieHeader(
	videoPath: string,
): Promise<{ durationSeconds: number; hasVideoTrack: boolean } | null> {
	const handle = await fs.open(videoPath, "r");
	try {
		const { size: fileSize } = await handle.stat();
		const header = Buffer.alloc(16);
		let offset = 0;
		while (offset + 8 <= fileSize) {
			const box = await readBoxHeader(handle, header, offset, fileSize);
			if (!box) return null;
			if (box.type === "moov") {
				if (box.boxSize > MAX_MOVIE_BOX_BYTES) return null;
				const movie = Buffer.alloc(box.boxSize - box.headerSize);
				await handle.read(movie, 0, movie.length, offset + box.headerSize);
				return parseMovieBox(movie);
			}
			offset += box.boxSize;
		}
		return null;
	} finally {
		await handle.close();
	}
}

function parseMovieBox(movie: Buffer): { durationSeconds: number; hasVideoTrack: boolean } | null {
	let durationSeconds: number | null = null;
	for (let offset = 0; offset + 8 <= movie.length; ) {
		const boxSize = movie.readUInt32BE(offset);
		if (boxSize < 8 || offset + boxSize > movie.length) return null;
		if (movie.toString("latin1", offset + 4, offset + 8) === "mvhd") {
			durationSeconds = readMovieHeaderDurationSeconds(movie, offset);
		}
		offset += boxSize;
	}
	if (durationSeconds === null) return null;
	return { durationSeconds, hasVideoTrack: hasVideoHandler(movie) };
}

/** The duration in the `mvhd` box at `offset`, or null without a timescale. */
function readMovieHeaderDurationSeconds(movie: Buffer, offset: number): number | null {
	const version = movie[offset + 8];
	const timescale = movie.readUInt32BE(offset + (version === 1 ? 28 : 20));
	const duration =
		version === 1
			? Number(movie.readBigUInt64BE(offset + 32))
			: movie.readUInt32BE(offset + 24);
	return timescale > 0 ? duration / timescale : null;
}

/** Whether any `hdlr` box (type, version/flags, pre_defined, then the handler type) is video. */
function hasVideoHandler(movie: Buffer): boolean {
	for (let index = movie.indexOf("hdlr"); index >= 0; index = movie.indexOf("hdlr", index + 4)) {
		if (movie.toString("latin1", index + 12, index + 16) === "vide") return true;
	}
	return false;
}

/**
 * Validates a recording whose writer already reported a completed file (the macOS
 * capture helper fails the stop otherwise): a movie header with a video track and a
 * duration proves the container was finalized, without spawning ffmpeg to decode a
 * frame (~50 ms on the stop-to-editor path). Anything else gets the full check.
 */
export async function validateFinalizedRecording(videoPath: string) {
	const stat = await fs.stat(videoPath);
	if (stat.isFile() && stat.size >= MIN_VALID_RECORDED_VIDEO_BYTES) {
		const movie = await readMovieHeader(videoPath).catch(() => null);
		if (movie?.hasVideoTrack && movie.durationSeconds > 0) {
			return { fileSizeBytes: stat.size, durationSeconds: movie.durationSeconds };
		}
	}
	return validateRecordedVideo(videoPath);
}

export async function validateRecordedVideo(videoPath: string) {
	const stat = await fs.stat(videoPath);
	if (!stat.isFile()) {
		throw new Error(`Recorded output is not a file: ${videoPath}`);
	}

	if (stat.size <= 0) {
		throw new Error(`Recorded output is empty: ${videoPath}`);
	}

	if (stat.size < MIN_VALID_RECORDED_VIDEO_BYTES) {
		throw new Error(
			`Recorded output is too small to contain playable video (${stat.size} bytes): ${videoPath}`,
		);
	}

	const ffmpegPath = getFfmpegBinaryPath();
	let stderr = "";

	try {
		const result = await execFileAsync(
			ffmpegPath,
			["-hide_banner", "-i", videoPath, "-map", "0:v:0", "-frames:v", "1", "-f", "null", "-"],
			{ timeout: 20000, maxBuffer: 10 * 1024 * 1024 },
		);
		stderr = result.stderr;
	} catch (error) {
		const execError = error as NodeJS.ErrnoException & {
			stderr?: string;
			signal?: NodeJS.Signals | null;
		};
		// A failure to start or finish FFmpeg says nothing about the video, so
		// report it as an FFmpeg problem instead of blaming the recording.
		if (execError.syscall?.startsWith("spawn")) {
			throw new Error(
				`FFmpeg could not start (${execError.code ?? execError.message}): ${ffmpegPath}`,
			);
		}
		if (execError.signal) {
			throw new Error(
				`FFmpeg was stopped by ${execError.signal} before it finished checking the recording: ${videoPath}`,
			);
		}
		const output = execError.stderr?.trim();
		throw new Error(output || `Recorded output could not be decoded: ${videoPath}`);
	}

	if (!/Stream #.*Video:/i.test(stderr)) {
		throw new Error(`Recorded output does not contain a readable video stream: ${videoPath}`);
	}

	const durationSeconds = parseFfmpegDurationSeconds(stderr);
	if (durationSeconds === null || durationSeconds <= 0) {
		throw new Error(`Recorded output has an invalid duration: ${videoPath}`);
	}

	return {
		fileSizeBytes: stat.size,
		durationSeconds,
	};
}
