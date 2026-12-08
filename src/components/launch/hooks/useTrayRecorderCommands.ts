import { useEffect, useRef } from "react";
import type { useScreenRecorder } from "../../../hooks/useScreenRecorder";

export function useTrayRecorderCommands(
	recorder: ReturnType<typeof useScreenRecorder>,
	pick: () => void,
) {
	const current = useRef({ recorder, pick });
	current.current = { recorder, pick };
	useEffect(
		() =>
			window.electronAPI.onTrayRecorderCommand(({ kind }) => {
				const { recorder, pick } = current.current;
				if (recorder.starting || recorder.countdownActive || recorder.finalizing) return;
				if (recorder.recording) {
					if (kind === "stop") recorder.toggleRecording();
					else if (kind === "pause") recorder.pauseRecording();
					else if (kind === "resume") recorder.resumeRecording();
					return;
				}
				if (kind === "record-window" || kind === "record-area") pick();
				else if (kind === "record-display" || kind === "record-last-area")
					recorder.toggleRecording();
			}),
		[],
	);
}
