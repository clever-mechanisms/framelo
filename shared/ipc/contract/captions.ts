/** IPC for auto captions: the Whisper executable and model, the model download, transcription. */
import type {
	CaptionCuePayload,
	WhisperModelDeleteTarget,
	WhisperModelId,
	WhisperModelsStatusResult,
	WhisperSmallModelDownloadState,
} from "../types";
import type { OkOrError, PathPickerResult } from "./results";

export interface CaptionsInvokeContract {
	"open-whisper-executable-picker": { args: []; result: PathPickerResult };
	"open-whisper-model-picker": { args: []; result: PathPickerResult };
	"get-whisper-small-model-status": {
		args: [];
		result: WhisperModelsStatusResult;
	};
	"download-whisper-small-model": {
		args: [modelId?: WhisperModelId];
		result: {
			success: boolean;
			modelId?: WhisperModelId;
			path?: string;
			alreadyDownloaded?: boolean;
			canceled?: boolean;
			error?: string;
		};
	};
	"cancel-whisper-model-download": {
		args: [modelId?: WhisperModelId];
		result: OkOrError;
	};
	"delete-whisper-small-model": { args: [target: WhisperModelDeleteTarget]; result: OkOrError };
	"generate-auto-captions": {
		args: [
			options: {
				videoPath: string;
				whisperExecutablePath?: string;
				whisperModelPath: string;
				language?: string;
				prompt?: string;
			},
		];
		result: { success: boolean; cues?: CaptionCuePayload[]; message?: string; error?: string };
	};
	"import-captions-file": {
		args: [];
		result: {
			success: boolean;
			path?: string;
			cues?: CaptionCuePayload[];
			canceled?: boolean;
			error?: string;
		};
	};
	"export-captions-file": {
		args: [
			options: {
				cues: Array<{ startMs: number; endMs: number; text: string }>;
				format?: "srt" | "vtt";
				suggestedName?: string;
			},
		];
		result: {
			success: boolean;
			path?: string;
			format?: "srt" | "vtt";
			canceled?: boolean;
			error?: string;
		};
	};
}

export interface CaptionsEventContract {
	"whisper-small-model-download-progress": [state: WhisperSmallModelDownloadState];
}
