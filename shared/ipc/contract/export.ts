/** IPC for video export: the native encoder session, audio muxing, temp files and GIF conversion. */
import type {
	CaptionSidecarPayload,
	ExportHardwareInfo,
	NativeVideoAudioMuxMetrics,
	NativeVideoExportFinishOptions,
	NativeVideoExportMuxAudioOptions,
	NativeVideoExportStartOptions,
	NativeVideoMetadataProbe,
} from "../types";
import type { Ok, OkOrError } from "./results";

type MuxResult = {
	success: boolean;
	tempPath?: string;
	error?: string;
	metrics?: NativeVideoAudioMuxMetrics;
};

export interface ExportInvokeContract {
	"probe-native-video-metadata": {
		args: [filePath: string];
		result: { success: boolean; metadata?: NativeVideoMetadataProbe; error?: string };
	};
	"get-export-hardware-info": {
		args: [];
		result: { success: boolean; hardware?: ExportHardwareInfo; error?: string };
	};
	"native-video-export-start": {
		args: [options: NativeVideoExportStartOptions];
		result: { success: boolean; sessionId?: string; encoderName?: string; error?: string };
	};
	"native-video-export-prepare-audio": {
		args: [
			sessionId: string,
			payload: { editedAudioData: ArrayBuffer; editedAudioMimeType?: string | null },
		];
		result: OkOrError;
	};
	"native-video-export-prepare-mux-audio": {
		args: [sessionId: string, options: NativeVideoExportMuxAudioOptions];
		result: { success: boolean; prepared?: boolean; error?: string };
	};
	"native-video-export-finish": {
		args: [sessionId: string, options?: NativeVideoExportFinishOptions];
		result: MuxResult & { encoderName?: string };
	};
	"native-video-export-cancel": { args: [sessionId: string]; result: OkOrError };
	"mux-exported-video-audio": {
		args: [videoData: ArrayBuffer, options?: NativeVideoExportFinishOptions];
		result: MuxResult;
	};
	"mux-exported-video-audio-from-path": {
		args: [videoPath: string, options?: NativeVideoExportFinishOptions];
		result: MuxResult;
	};
	"export-stream-open": {
		args: [options?: { extension?: string }];
		result: { success: boolean; streamId?: string; tempPath?: string; error?: string };
	};
	"export-stream-write": {
		args: [streamId: string, position: number, chunk: Uint8Array];
		result: OkOrError;
	};
	"export-stream-close": {
		args: [streamId: string, options?: { abort?: boolean }];
		result: {
			success: boolean;
			tempPath?: string | null;
			bytesWritten?: number;
			error?: string;
		};
	};
	"finalize-exported-video": {
		args: [
			payload: {
				tempPath: string;
				fileName: string;
				outputPath?: string | null;
				captionSidecar?: CaptionSidecarPayload;
			},
		];
		result: {
			success: boolean;
			path?: string;
			canceled?: boolean;
			message?: string;
			error?: string;
		};
	};
	"discard-exported-temp": { args: [tempPath: string]; result: OkOrError };
	"export-convert-to-gif": {
		args: [payload: { jobId: string; tempPath: string; frameRate: number }];
		result:
			| { success: true; tempPath: string }
			| { success: false; canceled?: boolean; error: string };
	};
	"export-convert-to-gif-cancel": { args: [jobId: string]; result: Ok };
	"save-exported-video": {
		args: [videoData: ArrayBuffer, fileName: string, captionSidecar?: CaptionSidecarPayload];
		result: { success: boolean; path?: string; message?: string; canceled?: boolean };
	};
	"write-exported-video-to-path": {
		args: [videoData: ArrayBuffer, outputPath: string, captionSidecar?: CaptionSidecarPayload];
		result: {
			success: boolean;
			path?: string;
			message?: string;
			error?: string;
			canceled?: boolean;
		};
	};
}

export interface ExportSendContract {
	"native-video-export-write-frames-async": [
		payload: { sessionId: string; requestId: number; frameDataList: Uint8Array[] },
	];
}

export interface ExportEventContract {
	"native-video-export-write-frame-result": [
		payload: { sessionId: string; requestId: number; success: boolean; error?: string },
	];
	"export-gif-progress": [payload: { jobId: string; progress: number }];
}
