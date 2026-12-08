import { Menu, Tray } from "electron";
import type { SavedCaptureArea } from "../shared/domain/appShell";
import { createIdleTrayIcon, createRecordingTimerTrayIcon } from "./trayIcon";
import { buildTrayMenu, type TrayActions } from "./trayMenu";

export function createTrayController(
	deps: TrayActions & {
		listRecent: () => Promise<string[]>;
		lastArea: () => SavedCaptureArea | null;
	},
) {
	let tray: Tray | null = null;
	let timer: ReturnType<typeof setInterval> | null = null;
	let recording = false;
	let paused = false;
	let epoch = 0;
	let pauseTime = 0;
	let revision = 0;
	let recent: string[] = [];
	const elapsed = () =>
		Math.max(0, Math.floor(((paused ? pauseTime : Date.now()) - epoch) / 1000));
	const updateImage = () =>
		tray?.setImage(
			recording ? createRecordingTimerTrayIcon(elapsed(), paused) : createIdleTrayIcon(),
		);
	const updateMenu = () => {
		if (tray)
			tray.setContextMenu(
				Menu.buildFromTemplate(
					buildTrayMenu(deps, {
						recording,
						paused,
						seconds: elapsed(),
						recent,
						lastArea: deps.lastArea(),
					}),
				),
			);
	};
	const refreshRecent = async () => {
		if (!tray) return;
		const request = ++revision;
		try {
			const files = await deps.listRecent();
			if (request !== revision) return;
			recent = files;
			updateMenu();
		} catch (error) {
			console.warn("Could not list recent recordings", error);
		}
	};
	const stopTimer = () => {
		if (timer) clearInterval(timer);
		timer = null;
	};
	const sync = () => {
		stopTimer();
		if (!tray) return;
		updateImage();
		updateMenu();
		if (recording && !paused) timer = setInterval(updateImage, 1000);
	};
	const dispose = () => {
		stopTimer();
		revision++;
		tray?.destroy();
		tray = null;
	};
	const setRecordingState = (state: {
		recording: boolean;
		paused: boolean;
		startedAtMs?: number;
	}) => {
		if (recording === state.recording && paused === state.paused) return;
		const now = Date.now();
		if (!recording && state.recording) epoch = state.startedAtMs ?? now;
		else if (paused && !state.paused) epoch += now - pauseTime;
		if (state.paused && !paused) pauseTime = now;
		recording = state.recording;
		paused = recording && state.paused;
		sync();
		if (!recording) void refreshRecent();
	};
	return {
		setRecordingState,
		updateMenu,
		refreshRecent,
		dispose,
		setPaused(value: boolean) {
			if (recording) setRecordingState({ recording, paused: value });
		},
		setEnabled(enabled: boolean) {
			if (!enabled) return dispose();
			if (tray) return;
			tray = new Tray(createIdleTrayIcon());
			tray.setToolTip("Framelo");
			sync();
			void refreshRecent();
		},
	};
}
