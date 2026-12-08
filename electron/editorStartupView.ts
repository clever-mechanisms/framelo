/** Resolve the destination before renderer code or project hydration runs. */
export function resolveEditorStartupView({
	projectPath,
	videoPath,
	recordingVideoPath,
	devInput,
	benchExport,
}: {
	projectPath?: string | null;
	videoPath?: string | null;
	recordingVideoPath?: string | null;
	devInput?: string;
	benchExport?: boolean;
}): "home" | "editor" {
	return projectPath || videoPath || recordingVideoPath || devInput || benchExport
		? "editor"
		: "home";
}
