import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { app } from "electron";
import { normalizeVideoSourcePath } from "../../ipcCore/utils";
import { getFfmpegBinaryPath } from "../ffmpeg/binary";
import { getBundledWhisperExecutableCandidates } from "../paths/binaries";
import { getSystemBinaryCandidates } from "../paths/systemBinaries";
import { resolveRecordingSession } from "../project/session";
import {
	getCompanionAudioStartDelayMs,
	getUsableCompanionAudioCandidates,
	isCompanionAudioSilent,
} from "../recording/companionAudio";
import { type CaptionAudioCandidate, getCaptionCompanionAudioCandidates } from "./audioCandidates";
import { mergeCaptionSources } from "./mergeSources";
import { readWhisperCaptionOutput, readWhisperLanguage } from "./output";
import { shouldRetryWhisperWithoutJson } from "./parser";
import { segmentCuesIntoPhrases } from "./segment";
import {
	parseSilenceIntervals,
	SILENCE_DETECT_MIN_S,
	SILENCE_NOISE_DB,
	type SilenceInterval,
} from "./silence";

const execFileAsync = promisify(execFile);

class NoCaptionAudioError extends Error {}

const MAX_WHISPER_PROMPT_CHARS = 500;

/** Benchmarked P-core thread cap: avoids oversubscribing E-cores / SMT siblings. */
export function getWhisperThreadCount(logicalCpus = os.cpus().length): number {
	const safeLogical =
		Number.isFinite(logicalCpus) && logicalCpus > 0 ? Math.floor(logicalCpus) : 4;
	return Math.min(safeLogical, 8, Math.max(4, Math.floor(safeLogical / 2)));
}

/** Normalizes user-provided custom vocabulary before passing it to whisper-cli `--prompt`. */
export function sanitizeWhisperPrompt(prompt?: string): string | null {
	if (typeof prompt !== "string") {
		return null;
	}
	const cleaned = prompt
		.replaceAll(/[\r\n\t]+/g, " ")
		.replaceAll(/\s{2,}/g, " ")
		.trim();
	if (!cleaned) {
		return null;
	}
	return cleaned.slice(0, MAX_WHISPER_PROMPT_CHARS);
}

function isCanceledWhisperError(error: unknown): boolean {
	if (!error || typeof error !== "object") {
		return false;
	}
	const candidate = error as {
		name?: unknown;
		code?: unknown;
		killed?: unknown;
		signal?: unknown;
	};
	if (candidate.name === "AbortError" || candidate.code === "ABORT_ERR") {
		return true;
	}
	return (
		candidate.killed === true &&
		(candidate.signal === "SIGTERM" || candidate.signal === "SIGINT")
	);
}

async function executeWhisper(whisperExecutablePath: string, args: string[]) {
	await execFileAsync(whisperExecutablePath, args, {
		timeout: 30 * 60 * 1000,
		maxBuffer: 20 * 1024 * 1024,
	});
}

async function runWhisperWithFallbacks(
	whisperExecutablePath: string,
	whisperBaseArgs: string[],
): Promise<{ jsonEnabled: boolean }> {
	try {
		await executeWhisper(whisperExecutablePath, [...whisperBaseArgs, "-ojf"]);
		return { jsonEnabled: true };
	} catch (error) {
		if (isCanceledWhisperError(error)) {
			throw error;
		}
		if (shouldRetryWhisperWithoutJson(error)) {
			return runWhisperSrtOnly(whisperExecutablePath, whisperBaseArgs, error);
		}
		return runWhisperCpuFallback(whisperExecutablePath, whisperBaseArgs, error);
	}
}

async function runWhisperSrtOnly(
	whisperExecutablePath: string,
	whisperBaseArgs: string[],
	initialError: unknown,
): Promise<{ jsonEnabled: boolean }> {
	console.warn(
		"[auto-captions] Whisper runtime does not support JSON full output, retrying with SRT only:",
		initialError,
	);
	try {
		await executeWhisper(whisperExecutablePath, whisperBaseArgs);
		return { jsonEnabled: false };
	} catch (error) {
		if (isCanceledWhisperError(error)) {
			throw error;
		}
		console.warn("[auto-captions] Whisper SRT-only run failed, retrying on CPU (-ng):", error);
		await executeWhisper(whisperExecutablePath, [...whisperBaseArgs, "-ng"]);
		return { jsonEnabled: false };
	}
}

async function runWhisperCpuFallback(
	whisperExecutablePath: string,
	whisperBaseArgs: string[],
	initialError: unknown,
): Promise<{ jsonEnabled: boolean }> {
	console.warn("[auto-captions] Whisper run failed, retrying on CPU (-ng):", initialError);
	try {
		await executeWhisper(whisperExecutablePath, [...whisperBaseArgs, "-ojf", "-ng"]);
		return { jsonEnabled: true };
	} catch (error) {
		if (isCanceledWhisperError(error) || !shouldRetryWhisperWithoutJson(error)) {
			throw error;
		}
		console.warn(
			"[auto-captions] Whisper CPU fallback does not support JSON full output, retrying SRT only:",
			error,
		);
		await executeWhisper(whisperExecutablePath, [...whisperBaseArgs, "-ng"]);
		return { jsonEnabled: false };
	}
}

async function ensureReadableFile(filePath: string, options?: { executable?: boolean }) {
	await fs.access(filePath, fsConstants.R_OK);
	if (options?.executable) {
		try {
			await fs.access(filePath, fsConstants.X_OK);
		} catch {
			throw new Error("The selected Whisper executable is not marked as executable.");
		}
	}
}

async function isExecutableFile(filePath: string) {
	try {
		await fs.access(filePath, fsConstants.R_OK | fsConstants.X_OK);
		return true;
	} catch {
		return false;
	}
}

// Names whisper.cpp installs (Homebrew ships whisper-cli; older builds use the others).
const WHISPER_BINARY_NAMES = ["whisper-cli", "whisper-cpp", "whisper", "main"];

export async function resolveWhisperExecutablePath(preferredPath?: string | null) {
	const candidatePaths = [
		preferredPath?.trim() || null,
		...getBundledWhisperExecutableCandidates(),
		process.env["WHISPER_CPP_PATH"]?.trim() || null,
		...getSystemBinaryCandidates(WHISPER_BINARY_NAMES),
	].filter((value): value is string => typeof value === "string" && value.length > 0);

	for (const candidate of candidatePaths) {
		const normalized = path.resolve(candidate);
		if (await isExecutableFile(normalized)) {
			return normalized;
		}
	}

	throw new Error(
		`No Whisper runtime was found for ${process.platform}/${process.arch}. ` +
			"This Framelo build is missing its bundled caption runtime. Reinstall or update Framelo, or select a whisper-cli executable in Caption settings.",
	);
}

async function resolveCaptionAudioCandidates(videoPath: string) {
	const candidates: Array<{ path: string; label: string }> = [];
	const seenPaths = new Set<string>();

	const pushCandidate = (candidatePath: string | null | undefined, label: string) => {
		const normalizedCandidatePath = normalizeVideoSourcePath(candidatePath);
		if (!normalizedCandidatePath || seenPaths.has(normalizedCandidatePath)) {
			return;
		}

		seenPaths.add(normalizedCandidatePath);
		candidates.push({ path: normalizedCandidatePath, label });
	};

	const companionAudio = await getUsableCompanionAudioCandidates(videoPath);
	const companions = getCaptionCompanionAudioCandidates(companionAudio);
	for (const candidate of companions.filter(
		(candidate) => candidate.label === "microphone audio sidecar",
	)) {
		pushCandidate(candidate.path, candidate.label);
	}
	pushCandidate(videoPath, "recording");
	for (const candidate of companions) {
		pushCandidate(candidate.path, candidate.label);
	}

	const requestedRecordingSession = await resolveRecordingSession(videoPath);
	pushCandidate(requestedRecordingSession?.webcamPath, "linked webcam recording");

	return candidates;
}

async function extractCaptionAudioSource(options: {
	videoPath: string;
	ffmpegPath: string;
	wavPath: string;
	candidates?: CaptionAudioCandidate[];
}) {
	const candidates =
		options.candidates ?? (await resolveCaptionAudioCandidates(options.videoPath));
	const attemptedCandidates: Array<{
		path: string;
		label: string;
		readable: boolean;
		extractedAudio: boolean;
		error?: string;
	}> = [];

	for (const candidate of candidates) {
		try {
			await ensureReadableFile(candidate.path);
			const delayMs = candidate.label.endsWith("audio sidecar")
				? ((await getCompanionAudioStartDelayMs(candidate.path)) ?? 0)
				: 0;
			await execFileAsync(
				options.ffmpegPath,
				[
					"-y",
					"-i",
					candidate.path,
					"-map",
					"0:a:0",
					"-vn",
					...(delayMs > 0 ? ["-af", `adelay=${delayMs}:all=1`] : []),
					"-ac",
					"1",
					"-ar",
					"16000",
					"-c:a",
					"pcm_s16le",
					options.wavPath,
				],
				{ timeout: 5 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 },
			);
			// Only confirmed digital silence rules a source out; quiet speech remains valid.
			if (await isCompanionAudioSilent(options.wavPath)) {
				throw new Error("Extracted audio contains only silence");
			}
			attemptedCandidates.push({ ...candidate, readable: true, extractedAudio: true });
			return candidate;
		} catch (error) {
			attemptedCandidates.push({
				...candidate,
				readable: true,
				extractedAudio: false,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	}

	console.warn(
		"[auto-captions] No audio source candidate could be extracted:",
		attemptedCandidates,
	);

	throw new NoCaptionAudioError(
		"No non-silent audio was found to transcribe in the recording or its companion files.",
	);
}

async function detectSilenceIntervals(options: {
	ffmpegPath: string;
	wavPath: string;
}): Promise<SilenceInterval[]> {
	// ffmpeg writes silencedetect results to stderr; the null muxer just runs the filter.
	const { stderr } = await execFileAsync(
		options.ffmpegPath,
		[
			"-hide_banner",
			"-nostats",
			"-i",
			options.wavPath,
			"-af",
			`silencedetect=noise=${SILENCE_NOISE_DB}dB:d=${SILENCE_DETECT_MIN_S}`,
			"-f",
			"null",
			"-",
		],
		{ timeout: 5 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 },
	);

	return parseSilenceIntervals(stderr ?? "");
}

async function generateCaptionsForSource(options: {
	videoPath: string;
	whisperExecutablePath?: string;
	whisperModelPath: string;
	language?: string;
	prompt?: string;
	candidates: CaptionAudioCandidate[];
}) {
	const ffmpegPath = getFfmpegBinaryPath();
	const normalizedVideoPath = normalizeVideoSourcePath(options.videoPath);
	if (!normalizedVideoPath) {
		throw new Error("Missing source video path.");
	}

	const whisperExecutablePath = await resolveWhisperExecutablePath(options.whisperExecutablePath);
	const whisperModelPath = path.resolve(options.whisperModelPath);
	await ensureReadableFile(whisperExecutablePath, { executable: true });
	await ensureReadableFile(whisperModelPath);

	const tempBase = path.join(
		app.getPath("temp"),
		`framelo-captions-${Date.now()}-${randomUUID().slice(0, 8)}`,
	);
	const wavPath = `${tempBase}.wav`;
	const outputBase = `${tempBase}-whisper`;
	const srtPath = `${outputBase}.srt`;
	const jsonPath = `${outputBase}.json`;

	try {
		const audioSource = await extractCaptionAudioSource({
			videoPath: normalizedVideoPath,
			ffmpegPath,
			wavPath,
			candidates: options.candidates,
		});

		const language = options.language?.trim() || "auto";
		const prompt = sanitizeWhisperPrompt(options.prompt);
		const whisperBaseArgs = [
			"-m",
			whisperModelPath,
			"-f",
			wavPath,
			"-osrt",
			"-of",
			outputBase,
			"-l",
			language,
			"-t",
			String(getWhisperThreadCount()),
			"-np",
			"-sns",
			// Do not carry a hallucinated phrase through later decoding windows.
			"-mc",
			"0",
			...(prompt ? ["--prompt", prompt] : []),
		];

		const { jsonEnabled } = await runWhisperWithFallbacks(
			whisperExecutablePath,
			whisperBaseArgs,
		);

		const cues = await readWhisperCaptionOutput(outputBase, jsonEnabled);
		// Whisper's detected language (or the one asked for), so "Remove silences" knows
		// which filler words to look for.
		const transcriptLanguage =
			(jsonEnabled ? await readWhisperLanguage(outputBase) : null) ??
			(language === "auto" ? null : language.toLowerCase());

		// Whisper cues run sentences together and don't break on pauses. Re-segment them
		// into one caption per sentence/phrase using Whisper's own word stream (punctuation
		// + pauses), backed by ground-truth acoustic silence (ffmpeg `silencedetect`).
		// Failure here must not block caption generation — fall back to raw.
		let cuesToReturn = cues;
		try {
			const silences = await detectSilenceIntervals({ ffmpegPath, wavPath });
			// An empty result is a valid resegmentation (e.g. every transcribed word fell
			// inside a long detected silence and was dropped as a hallucination), so take it
			// as-is. Only a thrown exception should fall back to the raw cues.
			cuesToReturn = segmentCuesIntoPhrases(cues, silences);
		} catch (error) {
			console.warn(
				"[auto-captions] Silence-aware re-segmentation failed, using raw cues:",
				error,
			);
		}

		return {
			cues: transcriptLanguage
				? cuesToReturn.map((cue) => ({ ...cue, language: transcriptLanguage }))
				: cuesToReturn,
			audioSourceLabel: audioSource.label,
		};
	} finally {
		await Promise.allSettled([
			fs.rm(wavPath, { force: true }),
			fs.rm(srtPath, { force: true }),
			fs.rm(jsonPath, { force: true }),
		]);
	}
}

export async function generateAutoCaptionsFromVideo(options: {
	videoPath: string;
	whisperExecutablePath?: string;
	whisperModelPath: string;
	language?: string;
	prompt?: string;
}) {
	const candidates = await resolveCaptionAudioCandidates(options.videoPath);
	const microphone = candidates.filter((source) => source.label === "microphone audio sidecar");
	const system = candidates.filter((source) => source.label === "system audio sidecar");
	const secondary = candidates.filter(
		(source) => !microphone.includes(source) && !system.includes(source),
	);
	if (microphone.length === 0) {
		return generateCaptionsForSource({ ...options, candidates: [...system, ...secondary] });
	}
	// Decode independently so simultaneous voices do not confuse recognition. The
	// sidecar replaces embedded system audio to avoid transcribing it twice.
	const transcribeTrack = async (sources: CaptionAudioCandidate[]) => {
		try {
			return (await generateCaptionsForSource({ ...options, candidates: sources })).cues;
		} catch (error) {
			if (!(error instanceof NoCaptionAudioError)) throw error;
			return null;
		}
	};
	const micCues = await transcribeTrack(microphone);
	const systemCues = await transcribeTrack([...system, ...secondary]);
	if (micCues === null && systemCues === null)
		throw new NoCaptionAudioError("No audio could be extracted from the recording.");
	return {
		cues: mergeCaptionSources(micCues ?? [], systemCues ?? []),
		audioSourceLabel: "microphone and system audio",
	};
}
