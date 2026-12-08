import { type Context, createContext, type ReactNode, useContext } from "react";
import type { EditorExportController } from "../export/useEditorExportController";
import type { TimelineEditing } from "../hooks/useTimelineEditingController";
import type { ProjectController } from "../project/useEditorProjectController";
import type { VideoEditorPresets } from "./useVideoEditorPresets";

/**
 * What the editor root's controllers hand to the shell and its panels, one context each. Each
 * controller returns the same object until one of its members changes, so a panel reading the
 * timeline commands skips a project save and nothing re-renders on playback.
 */
export type EditorControllers = {
	project: ProjectController;
	editing: TimelineEditing;
	exporting: EditorExportController;
	presets: VideoEditorPresets;
};

const ProjectControllerContext = createContext<ProjectController | null>(null);
const EditingControllerContext = createContext<TimelineEditing | null>(null);
const ExportControllerContext = createContext<EditorExportController | null>(null);
const PresetsControllerContext = createContext<VideoEditorPresets | null>(null);

function useRequiredController<T>(context: Context<T | null>, name: string): T {
	const value = useContext(context);
	if (value === null) throw new Error(`${name} needs the editor root above it`);
	return value;
}

/** Load, save, open, undo and the auto captions. */
export function useProjectController(): ProjectController {
	return useRequiredController(ProjectControllerContext, "useProjectController");
}

/** The timeline editing commands and the derived timeline. */
export function useEditingController(): TimelineEditing {
	return useRequiredController(EditingControllerContext, "useEditingController");
}

/** The export: its settings, the running export, the output size and its actions. */
export function useExportController(): EditorExportController {
	return useRequiredController(ExportControllerContext, "useExportController");
}

/** Saved looks, built-in looks and the default look. */
export function usePresetsController(): VideoEditorPresets {
	return useRequiredController(PresetsControllerContext, "usePresetsController");
}

/** Provides the controllers (the editor root's, or a test's stand-ins). */
export function EditorControllersProvider({
	project,
	editing,
	exporting,
	presets,
	children,
}: EditorControllers & { children: ReactNode }) {
	return (
		<ProjectControllerContext.Provider value={project}>
			<EditingControllerContext.Provider value={editing}>
				<ExportControllerContext.Provider value={exporting}>
					<PresetsControllerContext.Provider value={presets}>
						{children}
					</PresetsControllerContext.Provider>
				</ExportControllerContext.Provider>
			</EditingControllerContext.Provider>
		</ProjectControllerContext.Provider>
	);
}
