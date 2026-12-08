/** IPC for the Videos library: listing, importing, removing and revealing recordings. */
import type { ProjectPreviewData } from "../../domain/projectPreview";
import type {
	LibraryResult,
	RecordingImportResult,
	RecordingLibraryEntry,
	RecordingWebcamSource,
} from "../../domain/recordingLibrary";
import type { Ok, OkOrError, OkWithMessage } from "./results";

export interface LibraryInvokeContract {
	"get-recording-thumbnail": { args: [filePath: string]; result: LibraryResult<string> };
	"finish-recording-import": {
		args: [keepPath: string, commit?: boolean];
		result: OkOrError;
	};
	"cancel-recording-import": { args: []; result: Ok };
	"get-project-preview": {
		args: [projectPath: string];
		result: LibraryResult<ProjectPreviewData>;
	};
	"list-recordings": {
		args: [includeSources?: boolean];
		result: LibraryResult<RecordingLibraryEntry[]>;
	};
	"set-recordings-removed": {
		args: [paths: string[], removed: boolean];
		result: LibraryResult<null>;
	};
	"import-recording": {
		args: [currentPath: string, recordingPath: string, webcam?: RecordingWebcamSource];
		result: LibraryResult<RecordingImportResult>;
	};
	"delete-recording-file": { args: [filePath: string]; result: OkOrError };
	"reveal-in-folder": { args: [filePath: string]; result: OkWithMessage };
	"open-recordings-folder": { args: []; result: OkWithMessage };
	"get-recordings-directory": {
		args: [];
		result: { success: boolean; path: string; isDefault: boolean; error?: string };
	};
	"choose-recordings-directory": {
		args: [];
		result: {
			success: boolean;
			canceled?: boolean;
			path?: string;
			isDefault?: boolean;
			message?: string;
			error?: string;
		};
	};
}

export interface LibraryEventContract {
	/** Recordings were added or deleted outside the Videos library (the after-recording card). */
	"recording-library-changed": [];
}
