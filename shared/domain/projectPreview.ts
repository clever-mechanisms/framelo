/**
 * Envelope of a persisted project returned over IPC for dashboard previews.
 * The renderer normalizes `editor` against `ProjectEditorState` via `normalizeLoadedProjectEditor`.
 */
export interface ProjectFileEnvelope {
	version: number;
	projectId?: string;
	videoPath: string;
	editor: Record<string, unknown>;
}

export type ProjectPreviewData = {
	project: ProjectFileEnvelope;
	videoUrl: string;
	webcamUrl: string | null;
};
