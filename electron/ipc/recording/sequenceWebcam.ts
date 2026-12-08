import fs from "node:fs/promises";
import path from "node:path";
import type { RecordingWebcamSource } from "../../../src/types/recordingLibrary";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import { probeNativeVideoMetadata } from "../ffmpeg/metadata";
import { runFfmpeg } from "../ffmpeg/run";
import { rememberApprovedLocalReadPath, resolveApprovedLocalMediaPath } from "../project/manager";
import { persistRecordingSessionManifest, resolveRecordingSession } from "../project/session";

type Range = { startMs: number; endMs: number };
const rangesPath = (video: string) => `${video}.webcam-ranges.json`;
export const sequenceWebcamOutputs = (video: string) => [
	video.replace(/\.mp4$/, "-webcam.mp4"),
	video.replace(/\.mp4$/, ".framelo-session.json"),
	rangesPath(video),
];
async function linked(video: string): Promise<RecordingWebcamSource | undefined> {
	const session = await resolveRecordingSession(video);
	if (!session?.webcamPath) return undefined;
	const webcamPath = await fs.realpath(session.webcamPath);
	if (path.dirname(webcamPath) !== path.dirname(video))
		throw new Error("Linked webcam is outside the recording folder");
	let visibleRanges: Range[] | undefined;
	try {
		visibleRanges = JSON.parse(await fs.readFile(rangesPath(video), "utf8"));
	} catch {
		/* Original recordings have no range file. */
	}
	return { sourcePath: webcamPath, timeOffsetMs: session.timeOffsetMs ?? 0, visibleRanges };
}

type WebcamSegment = {
	index: number;
	source: RecordingWebcamSource | undefined;
	durationMs: number;
	/** Where the segment starts on the sequence timeline. */
	offsetMs: number;
};

/** Resolves the current sequence's webcam, re-approving one the renderer handed over. */
async function resolveBaseWebcam(current: string, currentWebcam?: RecordingWebcamSource) {
	if (currentWebcam === undefined) return linked(current);
	if (currentWebcam.sourcePath) {
		const approved = await resolveApprovedLocalMediaPath(currentWebcam.sourcePath);
		if (!approved) throw new Error("Current webcam is no longer available");
		currentWebcam.sourcePath = approved;
	}
	return currentWebcam;
}

/** Where a segment's webcam is visible on the sequence timeline, clipped to the segment. */
function getVisibleSequenceRanges(
	source: RecordingWebcamSource,
	segment: WebcamSegment,
	delayMs: number,
	sourceDurationSec: number,
): Range[] {
	const { durationMs, offsetMs } = segment;
	const active = source.visibleRanges ?? [
		{
			startMs: Math.max(0, delayMs),
			endMs: Math.min(durationMs, sourceDurationSec * 1000 + delayMs),
		},
	];
	const ranges: Range[] = [];
	for (const range of active) {
		if (!Number.isFinite(range.startMs) || !Number.isFinite(range.endMs)) continue;
		const startMs = Math.max(0, range.startMs);
		const endMs = Math.min(durationMs, range.endMs);
		if (endMs > startMs) ranges.push({ startMs: offsetMs + startMs, endMs: offsetMs + endMs });
	}
	return ranges;
}

/**
 * Encodes one segment's webcam at the sequence size (black frames when the segment has
 * none) and returns where the webcam is visible.
 */
async function encodeWebcamSegment(
	segment: WebcamSegment,
	size: { width: number; height: number },
	work: string,
	signal?: AbortSignal,
): Promise<Range[]> {
	const { index, source, durationMs } = segment;
	const { width, height } = size;
	const duration = durationMs / 1000;
	const args: string[] = [];
	let filter = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p`;
	let ranges: Range[] = [];
	if (source?.sourcePath) {
		const info = await probeNativeVideoMetadata(
			getFfmpegBinaryPath(),
			source.sourcePath,
			signal,
		);
		const delayMs = Number.isFinite(source.timeOffsetMs) ? source.timeOffsetMs : 0;
		args.push("-i", source.sourcePath);
		filter = `trim=start=${Math.max(0, -delayMs) / 1000},setpts=PTS-STARTPTS,${filter},tpad=start_mode=add:start_duration=${Math.max(0, delayMs) / 1000}:stop_mode=add:stop_duration=${duration},trim=duration=${duration}`;
		ranges = getVisibleSequenceRanges(source, segment, delayMs, info.duration);
	} else {
		args.push("-f", "lavfi", "-i", `color=c=black:s=${width}x${height}:r=30:d=${duration}`);
	}
	await runFfmpeg(
		[
			...args,
			"-an",
			"-vf",
			filter,
			"-t",
			String(duration),
			"-c:v",
			"libx264",
			"-preset",
			"fast",
			"-crf",
			"18",
			path.join(work, `webcam-${index}.mp4`),
		],
		signal,
	);
	return ranges;
}

export type SequenceWebcamInput = {
	/** The sequence so far, and the recording appended to it. */
	current: string;
	added: string;
	output: string;
	/** Scratch folder for the intermediate segments. */
	work: string;
	baseDurationMs: number;
	addedDurationMs: number;
	/** The current sequence's webcam as the editor has it; read from disk when undefined. */
	currentWebcam?: RecordingWebcamSource;
	signal?: AbortSignal;
};

/** Keep webcam media separate from the screen, including blank spans for screen-only clips. */
export async function composeSequenceWebcam({
	current,
	added,
	output,
	work,
	baseDurationMs,
	addedDurationMs,
	currentWebcam,
	signal,
}: SequenceWebcamInput) {
	const base = await resolveBaseWebcam(current, currentWebcam);
	const next = await linked(added);
	const firstPath = base?.sourcePath || next?.sourcePath;
	if (!firstPath) return undefined;
	const meta = await probeNativeVideoMetadata(getFfmpegBinaryPath(), firstPath, signal);
	const size = { width: Math.ceil(meta.width / 2) * 2, height: Math.ceil(meta.height / 2) * 2 };
	const segments: WebcamSegment[] = [
		{ index: 0, source: base, durationMs: baseDurationMs, offsetMs: 0 },
		{ index: 1, source: next, durationMs: addedDurationMs, offsetMs: baseDurationMs },
	];
	const ranges: Range[] = [];
	for (const segment of segments) {
		ranges.push(...(await encodeWebcamSegment(segment, size, work, signal)));
	}
	await fs.writeFile(
		path.join(work, "webcam-list.txt"),
		"file 'webcam-0.mp4'\nfile 'webcam-1.mp4'\n",
	);
	const webcamPath = sequenceWebcamOutputs(output)[0];
	await runFfmpeg(
		[
			"-f",
			"concat",
			"-safe",
			"1",
			"-i",
			path.join(work, "webcam-list.txt"),
			"-an",
			"-c:v",
			"copy",
			"-movflags",
			"+faststart",
			webcamPath,
		],
		signal,
	);
	await persistRecordingSessionManifest({ videoPath: output, webcamPath, timeOffsetMs: 0 });
	await fs.writeFile(rangesPath(output), JSON.stringify(ranges));
	await rememberApprovedLocalReadPath(webcamPath);
	return { sourcePath: webcamPath, timeOffsetMs: 0, visibleRanges: ranges };
}
