import type { ProjectEditorState } from "@/lib/project/projectPersistence";
import type { SessionPresentation } from "../../../../shared/ipc/types";

/**
 * Points the main process at a loaded project's media: a recording session when the project has
 * webcam footage, otherwise just the video. Throws when the media can't be opened.
 */
export async function activateProjectMedia(
	sourcePath: string,
	webcam: ProjectEditorState["webcam"],
	preserveProjectPath: boolean,
	applySessionPresentation: (session: SessionPresentation | null | undefined) => void,
): Promise<void> {
	if (webcam.sourcePath) {
		const result = await window.electronAPI.setCurrentRecordingSession(
			{
				videoPath: sourcePath,
				webcamPath: webcam.sourcePath,
				timeOffsetMs: webcam.timeOffsetMs,
			},
			{ preserveProjectPath },
		);
		if (result && !result.success) throw new Error("Could not load project media");
		const session = await window.electronAPI.getCurrentRecordingSession();
		applySessionPresentation(session?.success ? session.session : null);
	} else {
		const result = await window.electronAPI.setCurrentVideoPath(sourcePath, {
			preserveProjectPath,
		});
		if (!result.success) throw new Error("Could not load project media");
		applySessionPresentation(null);
	}
}
