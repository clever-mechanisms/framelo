import { createCountdownController } from "../countdownController";
import { setCountdownInProgress, setCountdownRemaining } from "../ipcCore/state";
import { createCountdownWindow, presentCountdownWindow } from "../windows";

let controller: ReturnType<typeof createCountdownController> | null = null;

/**
 * The one countdown controller. Settings IPC starts and cancels it; the native
 * recording start prepares its window right after the capture helper is spawned,
 * so the window loads while the helper boots instead of after it reports ready.
 * Created on first use so importing this module never touches window code.
 */
export function getCountdownController() {
	controller ??= createCountdownController(
		(options) => createCountdownWindow(options),
		(remaining) => {
			setCountdownRemaining(remaining);
			setCountdownInProgress(remaining !== null);
		},
		(win) => presentCountdownWindow(win),
	);
	return controller;
}
