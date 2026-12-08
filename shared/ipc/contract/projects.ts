/** IPC for the editor session and project files: opening, saving, the project library, close. */
import type {
	ProjectFileResult,
	ProjectLibraryEntry,
	ProjectSaveResult,
	RecordingSessionData,
} from "../types";
import type { Ok } from "./results";

export interface ProjectsInvokeContract {
	// Editor session
	"open-video-file-picker": {
		args: [options?: { includeProjects?: boolean }];
		result: {
			success: boolean;
			kind?: "media" | "project";
			path?: string;
			project?: unknown;
			extension?: string;
			message?: string;
			canceled?: boolean;
			error?: string;
		};
	};
	"set-current-video-path": {
		args: [
			path: string,
			options?: { preserveProjectPath?: boolean; hideOverlayCursorByDefault?: boolean },
		];
		result: { success: boolean; webcamPath: string | null };
	};
	"set-current-recording-session": {
		args: [session: RecordingSessionData, options?: { preserveProjectPath?: boolean }];
		result: Ok;
	};
	"get-current-recording-session": {
		args: [];
		result: { success: boolean; session?: RecordingSessionData };
	};
	"get-current-video-path": { args: []; result: { success: boolean; path?: string } };

	// Projects
	"create-project-file": {
		args: [data: unknown, thumbnail?: string | null, untitledName?: string];
		result: ProjectSaveResult;
	};
	"rename-library-project": {
		args: [path: string, name: string];
		result: { success: boolean; path?: string; error?: string };
	};
	"trash-project-files": {
		args: [paths: string[]];
		result: { success: boolean; deleted: string[]; errors: string[] };
	};
	"save-project-file": {
		args: [
			projectData: unknown,
			suggestedName?: string,
			existingProjectPath?: string,
			thumbnailDataUrl?: string | null,
		];
		result: ProjectSaveResult;
	};
	"save-project-file-named": {
		args: [
			projectData: unknown,
			projectName: string,
			thumbnailDataUrl?: string | null,
			mode?: "rename" | "copy",
		];
		result: ProjectSaveResult;
	};
	"load-project-file": { args: []; result: ProjectFileResult };
	"load-current-project-file": { args: []; result: ProjectFileResult };
	"get-projects-directory": {
		args: [];
		result: { success: boolean; path?: string; error?: string };
	};
	"list-project-files": {
		args: [];
		result: {
			success: boolean;
			projectsDir?: string | null;
			entries: ProjectLibraryEntry[];
			error?: string;
		};
	};
	"open-project-file-at-path": { args: [filePath: string]; result: ProjectFileResult };
}

export interface ProjectsSendContract {
	"set-has-unsaved-changes": [hasChanges: boolean];
	"save-before-close-done": [saved: boolean, requestId: unknown];
}

export interface ProjectsEventContract {
	"project-library-thumbnail-ready": [
		ready: { path: string; thumbnailPath: string; updatedAt: number },
	];
	/** A project file opened from Finder while this editor is open. */
	"open-project-file-request": [projectPath: string];
	"request-save-before-close": [requestId: number];
}
