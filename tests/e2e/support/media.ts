import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { promisify } from "node:util";

const require = createRequire(import.meta.url);
const ffmpegPath = require("ffmpeg-static") as string;
const execFileAsync = promisify(execFile);

function runFfmpeg(args: string[]) {
	return execFileAsync(ffmpegPath, ["-hide_banner", "-nostats", "-y", ...args], {
		maxBuffer: 16 * 1024 * 1024,
	});
}

export type ClipSpec = {
	seconds: number;
	width?: number;
	height?: number;
	fps?: number;
	/** A sine tone at this frequency as the clip's own audio track. */
	toneHz?: number;
	/** Movie fragments without a final index, like a capture cut short by a crash. */
	fragmented?: boolean;
};

/**
 * Writes a test-pattern clip with a tone as its sound when `toneHz` is set: H.264 and AAC in an
 * MP4, or VP9 and Opus in a WebM (like a browser recording).
 */
export async function writeClip(
	target: string,
	{ seconds, width = 1280, height = 720, fps = 30, toneHz, fragmented }: ClipSpec,
) {
	const webm = target.endsWith(".webm");
	const video = `testsrc2=size=${width}x${height}:rate=${fps}:duration=${seconds}`;
	const audio = toneHz
		? ["-f", "lavfi", "-i", `sine=frequency=${toneHz}:duration=${seconds}`]
		: [];
	const videoCodec = webm
		? ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8"]
		: ["-c:v", "libx264", "-preset", "ultrafast"];
	await runFfmpeg([
		...["-f", "lavfi", "-i", video, ...audio],
		...videoCodec,
		...["-pix_fmt", "yuv420p"],
		...(toneHz ? ["-c:a", webm ? "libopus" : "aac", "-shortest"] : []),
		...(fragmented ? ["-movflags", "frag_keyframe+empty_moov+default_base_moof"] : []),
		target,
	]);
}

/** Writes an AAC (.m4a) or PCM (.wav) sine tone, like a recording's audio sidecar. */
export async function writeTone(
	target: string,
	{ seconds, toneHz }: Required<Pick<ClipSpec, "seconds" | "toneHz">>,
) {
	await runFfmpeg(["-f", "lavfi", "-i", `sine=frequency=${toneHz}:duration=${seconds}`, target]);
}

/** The loudest sample of a file's first audio track in dBFS (-Infinity when silent). */
export async function audioPeakDb(filePath: string): Promise<number> {
	const { stderr } = await runFfmpeg([
		...["-i", filePath, "-map", "0:a:0", "-af", "volumedetect", "-f", "null", "-"],
	]);
	const peak = stderr.match(/max_volume: (-?[\d.]+|-inf) dB/);
	if (!peak) throw new Error(`No audio level in ${filePath}:\n${stderr}`);
	return peak[1] === "-inf" ? Number.NEGATIVE_INFINITY : Number(peak[1]);
}

/**
 * The md5 of `ffmpeg -i <file> -f framemd5 -`: one checksum per decoded video frame, so it changes
 * with any pixel or frame timing but not with container metadata (dates, encoder tags).
 */
export async function frameDigest(filePath: string): Promise<string> {
	const { stdout } = await runFfmpeg(["-i", filePath, "-map", "0:v:0", "-f", "framemd5", "-"]);
	return createHash("md5").update(stdout).digest("hex");
}

export type VideoProbe = {
	width: number;
	height: number;
	codec: string;
	durationSec: number;
	/** Decoded video frames, counted by remuxing the stream. */
	frames: number;
	hasAudio: boolean;
	/** The first audio track's codec ("aac", "opus", …), null without one. */
	audioCodec: string | null;
};

/**
 * Reads a video's stream info with the bundled FFmpeg (ffprobe-static's arm64 binary is an
 * x86_64 build, so it isn't used here).
 */
export async function probeVideo(filePath: string): Promise<VideoProbe> {
	const { stderr } = await execFileAsync(
		ffmpegPath,
		[
			"-hide_banner",
			"-nostats",
			"-i",
			filePath,
			"-map",
			"0:v:0",
			"-c",
			"copy",
			"-f",
			"null",
			"-",
		],
		{ maxBuffer: 16 * 1024 * 1024 },
	).catch((error: { stderr?: string }) => ({ stderr: error.stderr ?? String(error) }));
	const video = stderr.match(/Stream #0:\d+[^:]*: Video: (\w+)[^\n]*?, (\d{2,5})x(\d{2,5})/);
	const duration = stderr.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
	const frames = [...stderr.matchAll(/frame=\s*(\d+)/g)].at(-1);
	const audio = stderr.match(/Stream #0:\d+[^:]*: Audio: (\w+)/);
	if (!video || !duration || !frames) {
		throw new Error(`Could not read video info from ${filePath}:\n${stderr}`);
	}
	return {
		codec: video[1],
		width: Number(video[2]),
		height: Number(video[3]),
		durationSec: Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]),
		frames: Number(frames[1]),
		hasAudio: audio !== null,
		audioCodec: audio?.[1] ?? null,
	};
}
