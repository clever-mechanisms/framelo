/** IPC for recording audio: fallback tracks, mic cleanup, the background mix, silences and peaks. */
import type { CleanMicTrackResponse, MicNoiseRemovalLevel } from "../../domain/voiceCleanup";
import type { PathPickerResult } from "./results";

export interface AudioInvokeContract {
	"get-video-audio-fallback-paths": {
		args: [videoPath: string];
		result: {
			success: boolean;
			paths: string[];
			startDelayMsByPath?: Record<string, number>;
			silentPaths?: string[];
			/** The video's own audio track is the microphone alone (native, system audio off). */
			embeddedMicrophone?: boolean;
			error?: string;
		};
	};
	"clean-mic-track": {
		args: [request: { sourcePath: string; level: MicNoiseRemovalLevel }];
		result: CleanMicTrackResponse;
	};
	"wait-for-recording-audio-mix": {
		args: [videoPath: string];
		result: {
			success: boolean;
			status: "mixing" | "staged" | "published" | "failed" | "discarded" | null;
		};
	};
	"detect-recording-silences": {
		args: [
			options: {
				sources: Array<{ path: string; startDelayMs: number }>;
				videoDurationMs?: number | null;
				/** Quieter than this (dBFS) counts as silence; default -30. */
				noiseDb?: number;
			},
		];
		result:
			| { success: true; hasAudio: false }
			| { success: true; hasAudio: true; silences: Array<{ startMs: number; endMs: number }> }
			| { success: false; error: string };
	};
	"get-audio-waveform-peaks": {
		args: [filePath: string];
		result:
			| { success: true; peaks: Float32Array | null; durationMs: number }
			| { success: false; error: string };
	};
	"open-audio-file-picker": { args: []; result: PathPickerResult };
}

export interface AudioEventContract {
	"voice-cleanup-progress": [
		payload: { sourcePath: string; level: MicNoiseRemovalLevel; progress: number },
	];
	"recording-audio-mix-status": [
		event: { videoPath: string; status: "published" | "failed"; error?: string },
	];
}
