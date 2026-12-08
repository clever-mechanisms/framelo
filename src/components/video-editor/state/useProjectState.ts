import { useMemo, useState } from "react";
import type { EditorProjectData } from "@/lib/project/projectPersistence";
import type { RecordingLibraryEntry } from "@/types/recordingLibrary";
import type { ProjectLibraryEntry as SharedProjectLibraryEntry } from "../../../../shared/ipc/types";

/** A library project as main lists it, plus the raw recording a card was built from. */
export type ProjectLibraryEntry = SharedProjectLibraryEntry & {
	rawSource?: RecordingLibraryEntry;
};

/** The open project: its source, file, saved snapshot, and the project library. */
export function useProjectState() {
	const [videoPath, setVideoPath] = useState<string | null>(null);
	const [videoSourcePath, setVideoSourcePath] = useState<string | null>(null);
	const [currentProjectPath, setCurrentProjectPath] = useState<string | null>(null);
	const [projectLibraryLoading, setProjectLibraryLoading] = useState(true);
	const [projectLibraryEntries, setProjectLibraryEntries] = useState<ProjectLibraryEntry[]>([]);
	const [isEditingProjectName, setIsEditingProjectName] = useState(false);
	const [projectNameDraft, setProjectNameDraft] = useState("");
	const [isSavingProjectName, setIsSavingProjectName] = useState(false);
	const [lastSavedSnapshot, setLastSavedSnapshot] = useState<EditorProjectData | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);

	// One object per change, so a reader of the project context skips unrelated edits.
	return useMemo(
		() => ({
			videoPath,
			setVideoPath,
			videoSourcePath,
			setVideoSourcePath,
			currentProjectPath,
			setCurrentProjectPath,
			projectLibraryLoading,
			setProjectLibraryLoading,
			projectLibraryEntries,
			setProjectLibraryEntries,
			isEditingProjectName,
			setIsEditingProjectName,
			projectNameDraft,
			setProjectNameDraft,
			isSavingProjectName,
			setIsSavingProjectName,
			lastSavedSnapshot,
			setLastSavedSnapshot,
			loading,
			setLoading,
			error,
			setError,
		}),
		[
			videoPath,
			videoSourcePath,
			currentProjectPath,
			projectLibraryLoading,
			projectLibraryEntries,
			isEditingProjectName,
			projectNameDraft,
			isSavingProjectName,
			lastSavedSnapshot,
			loading,
			error,
		],
	);
}

/**
 * The project state as `EditorProjectContext` holds it. The hook's inferred return is the one
 * definition of its ~35 fields; restating them by hand would only duplicate it.
 */
export type ProjectState = ReturnType<typeof useProjectState>;
