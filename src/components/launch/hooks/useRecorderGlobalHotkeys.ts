import { useEffect, useRef } from "react";
import { type GlobalHotkeyAction, resolveRecorderHotkeyCommand } from "@/lib/globalHotkeys";
import type { useScreenRecorder } from "../../../hooks/useScreenRecorder";

/** System-wide shortcuts run the same actions as the recorder bar's buttons. */
export function useRecorderGlobalHotkeys(
	recorder: ReturnType<typeof useScreenRecorder>,
	source: { hasSelectedSource: boolean; sourceBusy: boolean; pickOnScreen: () => void },
) {
	const handleGlobalHotkey = useRef<((action: GlobalHotkeyAction) => void) | null>(null);
	handleGlobalHotkey.current = (action) => {
		const command = resolveRecorderHotkeyCommand(action, {
			recording: recorder.recording,
			paused: recorder.paused,
			finalizing: recorder.finalizing,
			starting: recorder.starting,
			countdownActive: recorder.countdownActive,
			hasSelectedSource: source.hasSelectedSource,
			sourceBusy: source.sourceBusy,
		});
		if (command === "start" || command === "stop") void recorder.toggleRecording();
		else if (command === "pickSource") source.pickOnScreen();
		else if (command === "pause") recorder.pauseRecording();
		else if (command === "resume") recorder.resumeRecording();
		else if (command === "restart") void recorder.restartRecording();
		else if (command === "discard") void recorder.cancelRecording();
	};
	useEffect(
		() => window.electronAPI.onGlobalHotkey((action) => handleGlobalHotkey.current?.(action)),
		[],
	);
}
