import { useEffect } from "react";
import { toast } from "@/components/ui/toast";
import { useI18n } from "@/contexts/I18nContext";

const RECORDING_AUDIO_MIX_FAILED_TOAST_ID = "recording-audio-mix-failed";

/**
 * Main mixes system + microphone audio into a just-stopped recording after the editor
 * opens it (electron/ipc/recording/backgroundAudioMix.ts). If that fails, the editor
 * keeps working from the separate tracks; tell the user, as a failed Stop used to.
 */
export function useRecordingAudioMixNotice(sourcePath: string | null) {
	const { t } = useI18n();
	useEffect(() => {
		const subscribe = window.electronAPI?.onRecordingAudioMixStatus;
		if (!subscribe || !sourcePath) return;
		return subscribe((event) => {
			if (event.status !== "failed" || event.videoPath !== sourcePath) return;
			// RULES §10: a one-line title; the reassurance goes in the muted description.
			toast.warning(t("editor.audioMix.failedTitle", "Couldn't mix in the microphone"), {
				id: RECORDING_AUDIO_MIX_FAILED_TOAST_ID,
				description: t(
					"editor.audioMix.failedDescription",
					"Nothing is lost: the system and microphone tracks are kept separately and still play and export with both.",
				),
				duration: 15000,
			});
		});
	}, [sourcePath, t]);
}
