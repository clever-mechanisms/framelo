import type { ProjectLibraryEntry } from "../state/useProjectState";

export type DashboardProps = {
	open: boolean;
	loading?: boolean;
	onOpenChange: (open: boolean) => void;
	entries: ProjectLibraryEntry[];
	onOpenProject: (path: string) => Promise<unknown>;
	onImportFile: () => Promise<void>;
	error: string | null;
	onDeleteProjects: (paths: string[]) => Promise<string[]>;
	onRenameProject: (path: string, name: string) => Promise<string>;
	/** Bumped to show Preferences, e.g. from the editor's ⌘, or the project menu. */
	preferencesRequest?: number;
};
