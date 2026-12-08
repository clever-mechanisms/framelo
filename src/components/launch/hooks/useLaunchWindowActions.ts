import { useCallback, useRef, useState } from "react";
import type { ProcessedDesktopSource } from "../../../../shared/ipc/types";
import { getRecordingSourceKind, type RecordingSourceKind } from "../recorderBarLabels";

/** The parts of a capture source the recorder bar reads. */
export type RecordingSource = Pick<ProcessedDesktopSource, "name"> &
	Partial<Omit<ProcessedDesktopSource, "name">>;

export function useLaunchWindowActions() {
	/** Name of the selected source; empty until one is picked. */
	const [selectedSource, setSelectedSource] = useState("");
	const [selectedSourceKind, setSelectedSourceKind] = useState<RecordingSourceKind>("screen");
	const [hasSelectedSource, setHasSelectedSource] = useState(false);
	/** The last screen or area chosen, so "What to record" can switch back to it from a window. */
	const [lastScreenSource, setLastScreenSource] = useState<RecordingSource | null>(null);
	const selectedSourceRef = useRef<RecordingSource | null>(null);

	/** Picks a video and opens it in the editor. */
	const openVideoFile = useCallback(async () => {
		const result = await window.electronAPI.openVideoFilePicker({ includeProjects: false });
		if (result.success && result.path) {
			await window.electronAPI.setCurrentVideoPath(result.path);
			await window.electronAPI.switchToEditor();
		}
	}, []);

	/** Picks a Framelo project file and opens it in the editor. */
	const openProjectFile = useCallback(async () => {
		const result = await window.electronAPI.loadProjectFile();
		if (result.canceled || !result.success) return;
		await window.electronAPI.switchToEditor();
	}, []);

	const syncSelectedSource = useCallback(
		(source: (Partial<RecordingSource> & { name?: string }) | null | undefined) => {
			if (source?.name) {
				const kind = getRecordingSourceKind(source);
				selectedSourceRef.current = { ...source, name: source.name };
				setSelectedSource(source.name);
				setSelectedSourceKind(kind);
				setHasSelectedSource(true);
				if (kind !== "window" && source.id)
					setLastScreenSource({ ...source, name: source.name });
				return;
			}
			selectedSourceRef.current = null;
			setSelectedSource("");
			setSelectedSourceKind("screen");
			setHasSelectedSource(false);
		},
		[],
	);

	return {
		selectedSource,
		selectedSourceKind,
		hasSelectedSource,
		selectedSourceRef,
		lastScreenSource,
		openVideoFile,
		openProjectFile,
		syncSelectedSource,
	};
}
