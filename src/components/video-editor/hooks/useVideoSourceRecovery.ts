import { useCallback, useEffect, useRef } from "react";
import { resolveVideoUrl } from "@/lib/project/projectPersistence";
import { useEditorProject, useEditorRefs } from "../state/editorStore";

/** Retry once through the permission-checked media API after a stale port/access failure. */
export function useVideoSourceRecovery() {
	const { videoSourcePath } = useEditorProject();
	const { readLatest, remountPreview: remount } = useEditorRefs();
	const attempted = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a different source gets its own recovery attempt.
	useEffect(() => {
		attempted.current = false;
	}, [videoSourcePath]);
	return useCallback(
		(message: string | null) => {
			const latest = () => readLatest().project;
			const current = latest();
			const source = current.videoSourcePath;
			if (!source || attempted.current || !message?.startsWith("Failed to load video")) {
				current.setError(message);
				return;
			}
			attempted.current = true;
			void resolveVideoUrl(source)
				.then((url) => {
					if (latest().videoSourcePath !== source) return;
					latest().setVideoPath(url);
					remount();
				})
				.catch(() => {
					if (latest().videoSourcePath === source) latest().setError(message);
				});
		},
		[readLatest, remount],
	);
}
