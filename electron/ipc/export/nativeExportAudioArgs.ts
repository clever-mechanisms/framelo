import { formatFfmpegSeconds } from "../ffmpeg/filters";
import {
	buildEditedTrackSourceAudioFilter,
	buildTrimmedSourceAudioFilter,
	type NativeVideoExportFinishOptions,
} from "../nativeVideoExport";

export function canCopyAudioCodecIntoMp4(codec?: string | null) {
	const normalized = (codec ?? "").trim().toLowerCase();
	if (!normalized) {
		return false;
	}

	return (
		normalized.includes("aac") ||
		normalized.includes("mp4a") ||
		normalized.includes("mpeg-4 audio") ||
		normalized.includes("mp3") ||
		normalized.includes("alac")
	);
}

/**
 * Whether finalizing with these options would filter or re-encode the audio.
 * Those exports prepare the AAC track while the video is still encoding so
 * finalization only stream-copies two tracks.
 */
export function needsPreparedSourceAudio(options: NativeVideoExportFinishOptions): boolean {
	if (!options.audioSourcePath) {
		return false;
	}
	switch (options.audioMode ?? "none") {
		case "trim-source":
			return true;
		case "edited-track":
			return options.editedTrackStrategy === "filtergraph-fast-path";
		case "copy-source":
			return !canCopyAudioCodecIntoMp4(options.audioSourceCodec);
		default:
			return false;
	}
}

/** The requested output duration in seconds, or null when none (or an invalid one) is set. */
function getOutputDurationSec(options: NativeVideoExportFinishOptions): number | null {
	const { outputDurationSec } = options;
	return typeof outputDurationSec === "number" &&
		Number.isFinite(outputDurationSec) &&
		outputDurationSec > 0
		? outputDurationSec
		: null;
}

/**
 * `-filter_complex`/`-map` arguments for an edited-track audio filtergraph. With a known
 * output duration the audio is padded and trimmed to it so it stays in sync with the video.
 */
function getEditedTrackFilterArgs(
	filter: string,
	outputDurationSec: number | null,
	videoMapArgs: string[],
): string[] {
	if (outputDurationSec === null) {
		return ["-filter_complex", filter, ...videoMapArgs, "-map", "[aout]"];
	}
	const duration = formatFfmpegSeconds(outputDurationSec * 1000);
	return [
		"-filter_complex",
		`${filter};[aout]apad,atrim=duration=${duration},asetpts=PTS-STARTPTS[aout_sync]`,
		...videoMapArgs,
		"-map",
		"[aout_sync]",
	];
}

/**
 * FFmpeg arguments that produce the finalize-time audio track on its own: the
 * same filters and AAC settings as {@link buildNativeVideoAudioMuxArgs}, reading
 * the source file as input 0 instead of as mux input 1.
 */
export function buildPreparedSourceAudioArgs(
	options: NativeVideoExportFinishOptions,
	outputPath: string,
): string[] {
	const audioMode = options.audioMode ?? "none";
	const audioSourcePath = options.audioSourcePath;
	if (!audioSourcePath) {
		throw new Error("Prepared source audio requires an audio source path");
	}
	const outputDurationSec = getOutputDurationSec(options);
	const args = ["-y", "-hide_banner", "-loglevel", "error", "-i", audioSourcePath];
	if (audioMode === "trim-source") {
		const filter = buildTrimmedSourceAudioFilter(options.trimSegments ?? [], "[0:a]");
		if (filter) {
			args.push("-filter_complex", filter, "-map", "[aout]");
		} else {
			args.push("-map", "0:a:0");
		}
	} else if (
		audioMode === "edited-track" &&
		options.editedTrackStrategy === "filtergraph-fast-path"
	) {
		const filter = buildEditedTrackSourceAudioFilter(
			options.editedTrackSegments ?? [],
			options.audioSourceSampleRate ?? 0,
			"[0:a]",
		);
		if (!filter) {
			throw new Error("Edited-track filtergraph inputs are incomplete for native export");
		}
		args.push(...getEditedTrackFilterArgs(filter, outputDurationSec, []));
	} else {
		args.push("-map", "0:a:0");
	}
	args.push("-vn", "-c:a", "aac", "-b:a", "192k");
	if (outputDurationSec !== null) {
		args.push("-t", formatFfmpegSeconds(outputDurationSec * 1000));
	}
	args.push(outputPath);
	return args;
}

export function buildNativeVideoAudioMuxArgs(
	videoPath: string,
	audioInputPath: string,
	outputPath: string,
	options: NativeVideoExportFinishOptions,
) {
	const audioMode = options.audioMode ?? "none";
	const useEditedTrackFiltergraph =
		audioMode === "edited-track" && options.editedTrackStrategy === "filtergraph-fast-path";
	const outputDurationSec = getOutputDurationSec(options);
	const args = [
		"-y",
		"-hide_banner",
		"-loglevel",
		"error",
		"-i",
		videoPath,
		"-i",
		audioInputPath,
	];

	if (audioMode === "trim-source") {
		const filter = buildTrimmedSourceAudioFilter(options.trimSegments ?? []);
		if (filter) {
			args.push("-filter_complex", filter, "-map", "0:v:0", "-map", "[aout]");
		} else {
			args.push("-map", "0:v:0", "-map", "1:a:0");
		}
	} else if (useEditedTrackFiltergraph) {
		const filter = buildEditedTrackSourceAudioFilter(
			options.editedTrackSegments ?? [],
			options.audioSourceSampleRate ?? 0,
		);
		if (!filter) {
			throw new Error("Edited-track filtergraph inputs are incomplete for native export");
		}
		args.push(...getEditedTrackFilterArgs(filter, outputDurationSec, ["-map", "0:v:0"]));
	} else {
		args.push("-map", "0:v:0", "-map", "1:a:0");
	}

	args.push("-c:v", "copy");
	if (audioMode === "copy-source" && canCopyAudioCodecIntoMp4(options.audioSourceCodec)) {
		args.push("-c:a", "copy");
	} else {
		args.push("-c:a", "aac", "-b:a", "192k");
	}
	if (outputDurationSec !== null) {
		args.push("-t", formatFfmpegSeconds(outputDurationSec * 1000));
	} else if (audioMode !== "copy-source") {
		args.push("-shortest");
	}
	args.push("-movflags", "+faststart", outputPath);

	return args;
}
