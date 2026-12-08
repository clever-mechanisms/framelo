import { EyeSlash, FilmStrip, FolderOpen, Gear, House, SignOut } from "@/components/ui/icons";
import { requestOpenPreferences } from "@/lib/preferencesRequest";
import type { useScopedT } from "../../contexts/I18nContext";
import type { MoreMenuAction } from "./popovers/MorePopover";

type LaunchT = ReturnType<typeof useScopedT>;

function openLibrary() {
	localStorage.setItem("framelo.open-dashboard", String(Date.now()));
	void window.electronAPI.showProjectDashboard();
}

function runMenuAction(action: () => Promise<void>) {
	void action().catch((error: unknown) => {
		console.error("Recorder bar action failed:", error);
	});
}

/**
 * The recorder bar's More menu: `idle` before recording, and `recording` for the recording
 * controls (Library and Hide only).
 */
export function buildRecorderMoreActions(
	t: LaunchT,
	{
		openVideoFile,
		openProjectFile,
	}: {
		openVideoFile: () => Promise<void>;
		openProjectFile: () => Promise<void>;
	},
): { idle: MoreMenuAction[][]; recording: MoreMenuAction[][] } {
	const libraryAction: MoreMenuAction = {
		id: "library",
		label: t("recording.library"),
		icon: <House size={16} />,
		onSelect: openLibrary,
	};
	const hideBarAction: MoreMenuAction = {
		id: "hide",
		label: t("recording.hideRecorderBar"),
		icon: <EyeSlash size={16} />,
		onSelect: () => window.electronAPI.hudOverlayHide(),
	};
	const idle: MoreMenuAction[][] = [
		[
			{
				id: "open-video",
				label: t("recording.openVideoFile"),
				icon: <FilmStrip size={16} />,
				onSelect: () => runMenuAction(openVideoFile),
			},
			{
				id: "open-project",
				label: t("recording.openProject"),
				icon: <FolderOpen size={16} />,
				onSelect: () => runMenuAction(openProjectFile),
			},
			libraryAction,
			{
				id: "preferences",
				label: t("recording.preferences"),
				icon: <Gear size={16} />,
				onSelect: requestOpenPreferences,
			},
		],
		[
			hideBarAction,
			{
				id: "quit",
				label: t("recording.quit"),
				icon: <SignOut size={16} />,
				onSelect: () => window.electronAPI.hudOverlayClose(),
			},
		],
	];
	return { idle, recording: [[libraryAction, hideBarAction]] };
}
