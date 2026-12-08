import { type BenchExportLaunch, readBenchExportLaunch } from "../benchExport/benchExportLaunch";
import { type EditorPreferences, loadEditorPreferences } from "../presets/editorPreferences";
import { type DevOpenRecordingConfig, getDevOpenRecordingConfig } from "./devOpenRecordingConfig";

/** What the editor reads once when it opens: the launch options and the saved preferences. */
export type EditorLaunch = {
	/** A benchmark launch (FRAMELO_SMOKE_EXPORT); null for every other launch. */
	benchExport: BenchExportLaunch | null;
	devConfig: DevOpenRecordingConfig;
	/** The editor preferences read when the editor opened; every tab's Reset returns to these. */
	initialPreferences: EditorPreferences;
};

export function readEditorLaunch(): EditorLaunch {
	const search = typeof window === "undefined" ? "" : window.location.search;
	return {
		benchExport: readBenchExportLaunch(search),
		devConfig: getDevOpenRecordingConfig(search),
		initialPreferences: loadEditorPreferences(),
	};
}
