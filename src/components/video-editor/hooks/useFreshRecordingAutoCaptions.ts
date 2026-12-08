import { useEffect } from "react";
import {
	loadAutoGenerateCaptionsPreference,
	subscribeAutoGenerateCaptionsPreference,
} from "@/lib/recordingPreferences";
import {
	type FreshRecordingAutoCaptions,
	resolveLocalWhisperModelReadiness,
	type WhisperModelStatusResult,
} from "../state/freshRecordingAutoCaptions";

interface UseFreshRecordingAutoCaptionsParams {
	videoPath: string | null;
	loading: boolean;
	isPreviewReady: boolean;
	autoCaptionsCount: number;
	isGeneratingCaptions: boolean;
	whisperModelPath: string | null;
	whisperModelDownloadStatus: "idle" | "downloading" | "downloaded" | "error";
	freshCaptions: FreshRecordingAutoCaptions;
	handleGenerateAutoCaptions: () => Promise<void>;
}

async function queryWhisperSmallModelStatus(): Promise<WhisperModelStatusResult> {
	try {
		return await window.electronAPI?.getWhisperSmallModelStatus?.();
	} catch {
		return null;
	}
}

/**
 * Triggers local auto-caption generation once when a fresh recording opens with the
 * `autoGenerateCaptions` preference enabled, no captions exist yet, and a local Whisper model
 * is already installed.
 */
export function useFreshRecordingAutoCaptions({
	videoPath,
	loading,
	isPreviewReady,
	autoCaptionsCount,
	isGeneratingCaptions,
	whisperModelPath,
	whisperModelDownloadStatus,
	freshCaptions,
	handleGenerateAutoCaptions,
}: UseFreshRecordingAutoCaptionsParams) {
	useEffect(() => {
		return subscribeAutoGenerateCaptionsPreference((enabled) => {
			if (!enabled) freshCaptions.awaitRecording(null);
		});
	}, [freshCaptions]);

	useEffect(() => {
		if (!videoPath || loading || !isPreviewReady) return;
		if (!freshCaptions.isAwaiting(videoPath)) return;

		if (!loadAutoGenerateCaptionsPreference()) {
			freshCaptions.markHandled(videoPath);
			return;
		}
		if (autoCaptionsCount > 0 || isGeneratingCaptions) {
			freshCaptions.markHandled(videoPath);
			return;
		}

		let cancelled = false;
		void queryWhisperSmallModelStatus().then((smallModelStatus) => {
			if (cancelled || !freshCaptions.isAwaiting(videoPath)) return;
			if (!loadAutoGenerateCaptionsPreference()) {
				freshCaptions.markHandled(videoPath);
				return;
			}
			const readiness = resolveLocalWhisperModelReadiness({
				whisperModelPath,
				whisperModelDownloadStatus,
				smallModelStatus,
			});
			if (readiness === "pending") return;
			freshCaptions.markHandled(videoPath);
			if (readiness === "ready") {
				void handleGenerateAutoCaptions();
			}
		});

		return () => {
			cancelled = true;
		};
	}, [
		videoPath,
		loading,
		isPreviewReady,
		autoCaptionsCount,
		isGeneratingCaptions,
		whisperModelPath,
		whisperModelDownloadStatus,
		freshCaptions,
		handleGenerateAutoCaptions,
	]);
}
