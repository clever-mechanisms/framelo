import path from "node:path";
import type { WhisperModelId, WhisperModelTier } from "../../shared/ipc/types";
import { USER_DATA_PATH } from "../appPaths";

export {
	PROJECT_FILE_EXTENSION,
	PROJECT_FILE_EXTENSIONS,
} from "../../src/lib/projectFileExtension";
export const PROJECTS_DIRECTORY_NAME = "Projects";
export const PROJECT_THUMBNAIL_SUFFIX = ".preview.png";
export const RECENT_PROJECTS_FILE = path.join(USER_DATA_PATH, "recent-projects.json");
export const MAX_RECENT_PROJECTS = 16;
export const SHORTCUTS_FILE = path.join(USER_DATA_PATH, "shortcuts.json");
export const RECORDINGS_SETTINGS_FILE = path.join(USER_DATA_PATH, "recordings-settings.json");
export const COUNTDOWN_SETTINGS_FILE = path.join(USER_DATA_PATH, "countdown-settings.json");
export const APP_SETTINGS_FILE = path.join(USER_DATA_PATH, "app-settings.json");
export const AUTO_RECORDING_PREFIX = "recording-";
export const ALLOW_FRAMELO_WINDOW_CAPTURE = Boolean(process.env["VITE_DEV_SERVER_URL"]);
export const RECORDING_SESSION_MANIFEST_SUFFIX = ".framelo-session.json";
// Written next to a macOS capture when it starts, removed once its stop finalized it.
export const CAPTURE_IN_PROGRESS_SUFFIX = ".framelo-capture.json";

export const WHISPER_MODEL_DIR = path.join(USER_DATA_PATH, "whisper");
/** Legacy single model path kept for backwards compatibility with earlier installs. */
export const WHISPER_LEGACY_SMALL_MODEL_PATH = path.join(WHISPER_MODEL_DIR, "ggml-small.bin");
/** Pinned `ggerganov/whisper.cpp` Hugging Face commit for verifiable GGML downloads. */
export const WHISPER_MODEL_HF_COMMIT = "5359861c739e955e79d9a303bcbc70fb988958b1";
export const DEFAULT_WHISPER_MODEL_ID: WhisperModelId = "large-v3-turbo-q5_0";

export type WhisperModelCatalogEntry = {
	id: WhisperModelId;
	tier: WhisperModelTier;
	fileName: string;
	sizeBytes: number;
	sha256: string;
	url: string;
	path: string;
	recommended?: boolean;
};

function whisperModelDownloadUrl(fileName: string): string {
	return `https://huggingface.co/ggerganov/whisper.cpp/resolve/${WHISPER_MODEL_HF_COMMIT}/${fileName}`;
}

export const WHISPER_MODEL_CATALOG: readonly WhisperModelCatalogEntry[] = [
	{
		id: "small-q5_1",
		tier: "fast",
		fileName: "ggml-small-q5_1.bin",
		sizeBytes: 190_085_487,
		sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
		url: whisperModelDownloadUrl("ggml-small-q5_1.bin"),
		path: path.join(WHISPER_MODEL_DIR, "ggml-small-q5_1.bin"),
	},
	{
		id: "large-v3-turbo-q5_0",
		tier: "recommended",
		fileName: "ggml-large-v3-turbo-q5_0.bin",
		sizeBytes: 574_041_195,
		sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
		url: whisperModelDownloadUrl("ggml-large-v3-turbo-q5_0.bin"),
		path: path.join(WHISPER_MODEL_DIR, "ggml-large-v3-turbo-q5_0.bin"),
		recommended: true,
	},
	{
		id: "large-v3-turbo-q8_0",
		tier: "best",
		fileName: "ggml-large-v3-turbo-q8_0.bin",
		sizeBytes: 874_188_075,
		sha256: "317eb69c11673c9de1e1f0d459b253999804ec71ac4c23c17ecf5fbe24e259a1",
		url: whisperModelDownloadUrl("ggml-large-v3-turbo-q8_0.bin"),
		path: path.join(WHISPER_MODEL_DIR, "ggml-large-v3-turbo-q8_0.bin"),
	},
];
/** The audio sidecar file names a recording can have, and which capture writes each pair. */
export const COMPANION_AUDIO_LAYOUTS = [
	// The ScreenCaptureKit helper's system and microphone tracks.
	{ layout: "native-m4a" as const, systemSuffix: ".system.m4a", micSuffix: ".mic.m4a" },
	// A PCM pair, as the removed Windows capture wrote it; kept so those recordings open.
	{ layout: "pcm-wav" as const, systemSuffix: ".system.wav", micSuffix: ".mic.wav" },
	// ScreenCaptureKit system audio can be paired with a browser microphone fallback.
	{
		layout: "native-system-browser-mic" as const,
		systemSuffix: ".system.m4a",
		micSuffix: ".mic.wav",
	},
	{ layout: "browser-webm" as const, systemSuffix: ".system.webm", micSuffix: ".mic.webm" },
];

export const CURSOR_TELEMETRY_VERSION = 2;
export const CURSOR_SAMPLE_INTERVAL_MS = 33;
export const MAX_CURSOR_SAMPLES = 60 * 60 * 30; // 1 hour @ 30Hz
