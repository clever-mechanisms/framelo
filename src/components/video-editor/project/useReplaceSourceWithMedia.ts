import { useCallback } from "react";
import { toast } from "@/components/ui/toast";
import { fromFileUrl, resolveVideoUrl } from "@/lib/project/projectPersistence";
import { DEFAULT_WEBCAM_TIME_OFFSET_MS } from "@/lib/scene/model/webcam";
import { useEditorAppearance, useEditorRefs } from "../state/editorStore";
import { webcamFootage } from "../state/openSource";

/**
 * Replaces the open source with an imported media file as a new, unsaved project: no project
 * path, no saved snapshot, a clean timeline and no webcam. Throws when the media can't be opened.
 */
export function useReplaceSourceWithMedia(refreshProjectLibrary: () => Promise<void>) {
	const { autoApplyFreshRecordingAutoZooms } = useEditorAppearance();
	const { projectBrowser, openSource, rewindPreview } = useEditorRefs();
	return useCallback(
		async (mediaPath: string) => {
			const sourcePath = fromFileUrl(mediaPath);
			const setPathResult = await window.electronAPI.setCurrentVideoPath(sourcePath, {
				preserveProjectPath: false,
			});
			if (!setPathResult.success) throw new Error("Could not load media");
			const sourceVideoUrl = await resolveVideoUrl(sourcePath);
			// The preview remounts: re-importing the open file keeps its URL, so nothing else
			// would reload it.
			rewindPreview();
			openSource({
				sourcePath,
				videoUrl: sourceVideoUrl,
				edit: { kind: "fresh" },
				awaitAutoZooms: autoApplyFreshRecordingAutoZooms ? sourceVideoUrl : null,
				presentation: null,
				webcam: webcamFootage(null, DEFAULT_WEBCAM_TIME_OFFSET_MS),
			});
			projectBrowser.close();
			await refreshProjectLibrary();
			toast.success("Media imported");
		},
		[
			autoApplyFreshRecordingAutoZooms,
			projectBrowser,
			openSource,
			rewindPreview,
			refreshProjectLibrary,
		],
	);
}
