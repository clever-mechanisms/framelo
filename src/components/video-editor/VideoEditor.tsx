import { type ReactNode, useEffect, useMemo, useRef } from "react";
import type { RenderTimeline } from "@/lib/scene/editTimeline";
import { useBenchExportAutomation } from "./benchExport/useBenchExportAutomation";
import { EditorControllersProvider } from "./controllers/editorControllers";
import { useVideoEditorPresets } from "./controllers/useVideoEditorPresets";
import { DEFAULT_EXPORT_OVERRIDES } from "./export/exportOverrides";
import { useEditorExportController } from "./export/useEditorExportController";
import { useTimelineEditingController } from "./hooks/useTimelineEditingController";
import { EditorShell } from "./layout/EditorShell";
import { type EditorLaunch, readEditorLaunch } from "./project/editorLaunch";
import { useEditorProjectController } from "./project/useEditorProjectController";
import { useEditorProjectLibrary } from "./project/useProjectLibraryController";
import {
	EditorStoreProvider,
	useEditorPreview,
	useEditorProject,
	useEditorRefs,
	useEditorTimeline,
} from "./state/editorStore";

export default function VideoEditor() {
	// The launch options and preferences are read once, when the editor opens.
	const launch = useMemo(readEditorLaunch, []);
	return (
		<EditorStoreProvider initialPreferences={launch.initialPreferences}>
			<EditorRoot launch={launch}>
				<EditorShell />
			</EditorRoot>
		</EditorStoreProvider>
	);
}

/**
 * Runs the editor's controllers over the store and hands their actions to the shell. The shell
 * comes in as `children`, so a root render (playback starting, a load step) re-renders only the
 * panels whose store values or controllers changed.
 */
function EditorRoot({ launch, children }: { launch: EditorLaunch; children: ReactNode }) {
	const { benchExport } = launch;
	const project = useEditorProject();
	const { cursorTelemetrySourcePath } = useEditorTimeline();
	const { duration, isPreviewReady } = useEditorPreview();
	const { freshZoom, freshCaptions } = useEditorRefs();

	useEffect(() => {
		freshZoom.resetSource();
		freshZoom.cancel();
		freshCaptions.resetSource();
		return () => freshZoom.cancel();
	}, [freshZoom, freshCaptions]);

	const presets = useVideoEditorPresets();
	const renderTimelineRef = useRef<RenderTimeline | null>(null);
	const library = useEditorProjectLibrary(renderTimelineRef);
	const { refreshProjectLibrary } = library;
	useEffect(() => {
		void refreshProjectLibrary();
	}, [refreshProjectLibrary]);

	const projectController = useEditorProjectController(
		launch,
		library,
		presets.applyDefaultLookForNewRecording,
	);
	const editing = useTimelineEditingController(
		projectController.snapshot.currentSourcePath,
		projectController.history,
	);
	const { renderTimeline, audio, projection } = editing;
	// Thumbnails render the same timeline as the export.
	useEffect(() => {
		renderTimelineRef.current = renderTimeline;
	}, [renderTimeline]);

	const exportEditing = useMemo(
		() => ({
			audio,
			renderTimeline,
			effectiveCaptionRegions: projection.effectiveCaptionRegions,
		}),
		[audio, renderTimeline, projection.effectiveCaptionRegions],
	);
	const exporting = useEditorExportController(
		benchExport?.exportOverrides ?? DEFAULT_EXPORT_OVERRIDES,
		exportEditing,
	);
	useBenchExportAutomation({
		launch: benchExport,
		cursorTelemetrySourcePath,
		duration,
		error: project.error,
		isPreviewReady,
		loading: project.loading,
		sourceAudioStatus: audio.sourceAudioFallbackStatus,
		videoPath: project.videoPath,
		videoSourcePath: project.videoSourcePath,
		handleExport: exporting.handleExport,
	});
	return (
		<EditorControllersProvider
			project={projectController}
			editing={editing}
			exporting={exporting}
			presets={presets}
		>
			{children}
		</EditorControllersProvider>
	);
}
