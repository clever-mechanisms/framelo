import { useEffect, useState } from "react";
import type { KeystrokeEvent } from "@/lib/keystrokes";

const NO_KEYSTROKES: KeystrokeEvent[] = [];

/**
 * Loads the keystrokes recorded with the video (opt-in, `<video>.keystrokes.json`), which
 * the keystroke overlay shows (`useKeystrokeOverlay`).
 */
export function useKeystrokeTelemetry(videoSourcePath: string | null): KeystrokeEvent[] {
	const [loaded, setLoaded] = useState<{ path: string; events: KeystrokeEvent[] } | null>(null);

	useEffect(() => {
		if (!videoSourcePath) {
			return;
		}

		let active = true;
		void (async () => {
			try {
				const result = await window.electronAPI.getKeystrokeTelemetry(videoSourcePath);
				if (active) {
					setLoaded({
						path: videoSourcePath,
						events: result?.success ? result.events : NO_KEYSTROKES,
					});
				}
			} catch (error) {
				console.warn("Unable to load keystroke telemetry:", error);
				if (active) setLoaded({ path: videoSourcePath, events: NO_KEYSTROKES });
			}
		})();
		return () => {
			active = false;
		};
	}, [videoSourcePath]);

	return loaded?.path === videoSourcePath ? loaded.events : NO_KEYSTROKES;
}
