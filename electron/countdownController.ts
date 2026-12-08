import type { BrowserWindow } from "electron";
import * as ipc from "./ipcCore/typedIpc";

type Result = { success: boolean; cancelled?: boolean; error?: string };
type CreateWindow = (options: { showWhenLoaded: boolean }) => BrowserWindow;
type PresentWindow = (win: BrowserWindow) => void;

/** A countdown window prepared for a Record click that never starts is closed after this. */
const PREPARED_COUNTDOWN_TTL_MS = 20_000;

/** Every countdown exit settles the IPC request, including cancellation during window load. */
export function createCountdownController(
	createWindow: CreateWindow,
	onRemaining: (seconds: number | null) => void,
	presentWindow: PresentWindow = (win) => win.show(),
) {
	let finishActive: ((result: Result) => void) | null = null;
	let prepared: { win: BrowserWindow; timer: ReturnType<typeof setTimeout> } | null = null;

	const discardPrepared = () => {
		if (!prepared) return;
		const { win, timer } = prepared;
		prepared = null;
		clearTimeout(timer);
		if (!win.isDestroyed()) win.close();
	};
	const takePrepared = (): BrowserWindow | null => {
		if (!prepared) return null;
		const { win, timer } = prepared;
		prepared = null;
		clearTimeout(timer);
		if (win.isDestroyed() || win.webContents.isDestroyed()) return null;
		return win;
	};

	return {
		/**
		 * Creates the countdown window hidden so its renderer loads while the capture
		 * helper starts; the next start() shows it instead of creating a fresh one.
		 */
		prepare(): { success: boolean; error?: string } {
			if (finishActive || prepared) return { success: true };
			try {
				const win = createWindow({ showWhenLoaded: false });
				const timer = setTimeout(() => {
					if (prepared?.win === win) discardPrepared();
				}, PREPARED_COUNTDOWN_TTL_MS);
				win.once("closed", () => {
					if (prepared?.win === win) {
						clearTimeout(prepared.timer);
						prepared = null;
					}
				});
				prepared = { win, timer };
				return { success: true };
			} catch (error) {
				return { success: false, error: String(error) };
			}
		},
		start(seconds: number): Promise<Result> {
			if (finishActive)
				return Promise.resolve({ success: false, error: "Countdown already in progress" });
			if (!Number.isFinite(seconds) || seconds < 0) {
				discardPrepared();
				return Promise.resolve({ success: false, error: "Invalid countdown delay" });
			}
			return new Promise((resolve) => {
				let win: BrowserWindow | undefined;
				let reusedPreparedWindow = false;
				let timer: ReturnType<typeof setInterval> | undefined;
				let settled = false;
				let started = false;
				let remaining = Math.ceil(seconds);
				const finish = (result: Result) => {
					if (settled) return;
					settled = true;
					if (timer) clearInterval(timer);
					finishActive = null;
					onRemaining(null);
					if (win) {
						win.removeListener("closed", cancel);
						win.webContents.removeListener("did-finish-load", begin);
						win.webContents.removeListener("did-fail-load", fail);
						win.webContents.removeListener("render-process-gone", cancel);
					}
					resolve(result);
					if (win && !win.isDestroyed()) win.close();
				};
				const cancel = () => finish({ success: false, cancelled: true });
				const fail = () =>
					finish({ success: false, error: "Countdown window failed to load" });
				const tick = () => {
					if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
						cancel();
						return;
					}
					onRemaining(remaining);
					ipc.send(win.webContents, "countdown-tick", remaining);
				};
				const step = () => {
					remaining--;
					if (remaining <= 0) finish({ success: true });
					else tick();
				};
				const begin = () => {
					if (settled || started) return;
					started = true;
					if (remaining === 0) {
						finish({ success: true });
						return;
					}
					// A prepared window was created hidden; show it now that it is loaded.
					if (win && reusedPreparedWindow) presentWindow(win);
					tick();
					if (settled) return;
					timer = setInterval(step, 1000);
				};
				finishActive = finish;
				onRemaining(remaining);
				try {
					const preparedWindow = takePrepared();
					reusedPreparedWindow = preparedWindow !== null;
					win = preparedWindow ?? createWindow({ showWhenLoaded: true });
					win.once("closed", cancel);
					win.webContents.once("did-fail-load", fail);
					win.webContents.once("render-process-gone", cancel);
					if (win.webContents.isLoadingMainFrame())
						win.webContents.once("did-finish-load", begin);
					else begin();
				} catch (error) {
					finish({ success: false, error: String(error) });
				}
			});
		},
		cancel() {
			discardPrepared();
			finishActive?.({ success: false, cancelled: true });
			return { success: true };
		},
	};
}
