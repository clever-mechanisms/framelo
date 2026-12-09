import path from "node:path";
import type { MenuItemConstructorOptions as Item } from "electron";
import type { SavedCaptureArea, TrayRecorderCommand } from "../shared/domain/appShell";
import { formatTrayTime } from "./trayIcon";

export type TrayActions = {
	command: (kind: TrayRecorderCommand["kind"]) => void;
	openRecent: (file: string) => void;
	openLibrary: () => void;
	openPreferences: () => void;
	quit: () => void;
};

export function buildTrayMenu(
	actions: TrayActions,
	state: {
		recording: boolean;
		paused: boolean;
		seconds: number;
		lastArea: SavedCaptureArea | null;
		recent: readonly string[];
	},
): Item[] {
	const command = (label: string, kind: TrayRecorderCommand["kind"]): Item => ({
		label,
		click: () => actions.command(kind),
	});
	const items: Item[] = [];
	if (state.recording) {
		items.push(
			{
				label:
					(state.paused ? "Paused" : "Recording") + " · " + formatTrayTime(state.seconds),
				enabled: false,
			},
			state.paused
				? command("Resume Recording", "resume")
				: command("Pause Recording", "pause"),
			command("Stop Recording", "stop"),
		);
	} else {
		items.push(
			command("Record Display", "record-display"),
			command("Record Window", "record-window"),
			command("Record Area", "record-area"),
		);
		if (state.lastArea)
			items.push(
				command(
					`Record Last Area (${state.lastArea.width}×${state.lastArea.height})`,
					"record-last-area",
				),
			);
	}
	const submenu: Item[] = state.recent.slice(0, 5).map((file) => ({
		label: path.basename(file),
		enabled: !state.recording,
		click: () => actions.openRecent(file),
	}));
	if (!submenu.length) submenu.push({ label: "No recent recordings", enabled: false });
	items.push(
		{ type: "separator" },
		{ label: "Recent Recordings", enabled: !state.recording, submenu },
	);
	if (!state.recording) items.push({ type: "separator" });
	return [
		...items,
		{ label: "Open Library", enabled: !state.recording, click: actions.openLibrary },
		{ label: "Preferences…", enabled: !state.recording, click: actions.openPreferences },
		{ type: "separator" },
		{ label: "Quit Framelo", click: actions.quit },
	];
}
