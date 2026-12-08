import { useCallback, useMemo } from "react";
import type { EditorProjectData, ProjectEditorState } from "@/lib/project/projectPersistence";
import { DEFAULT_ZOOM_ENGINE } from "@/lib/scene/camera/zoomTimeline";
import type { EditorIds } from "@/lib/scene/editorIds";
import { EMPTY_EDIT_TIMELINE, pickEditTimeline } from "@/lib/scene/editTimeline";
import { sceneSettingsFromProjectFields } from "@/lib/scene/sceneProjectFields";
import type { WebcamSettings } from "@/lib/scene/sceneSettings";
import type { SessionPresentation } from "../../../../shared/ipc/types";
import type { FreshRecordingAutoCaptions } from "./freshRecordingAutoCaptions";
import type { FreshRecordingAutoZoom } from "./freshRecordingAutoZoom";
import type { AppearanceState } from "./useAppearanceState";
import type { EditorPlaybackActions, EditorSessionRefs } from "./useEditorSessionState";
import type { ProjectState } from "./useProjectState";
import type { TimelineState } from "./useTimelineState";

/** The webcam fields a new source sets: its footage (none: `sourcePath` null) and offset. */
type WebcamFootage = Pick<
	WebcamSettings,
	"visibleRanges" | "enabled" | "sourcePath" | "timeOffsetMs"
>;

/** The webcam footage that comes with a source; its visible ranges start over. */
export function webcamFootage(sourcePath: string | null, timeOffsetMs: number): WebcamFootage {
	return { visibleRanges: undefined, enabled: Boolean(sourcePath), sourcePath, timeOffsetMs };
}

/** A loaded project: its file, editor state and the snapshot it was saved as. */
type LoadedProjectEdit = {
	kind: "project";
	projectPath: string | null;
	editor: ProjectEditorState;
	/** The file stored a clip list (an empty one means the user deleted all footage). */
	hasExplicitClipRegions: boolean;
	savedSnapshot: EditorProjectData;
};

/** What the editor opens and what comes with it. Omitted fields leave that part as it is. */
export type OpenSourceRequest = {
	/** The source file, and the URL the preview loads it from. */
	sourcePath: string;
	videoUrl: string;
	/**
	 * The edit over the source: `fresh` (an unsaved recording or video: no project file, an
	 * empty timeline and history) or a loaded project. Omitted, the open edit stays (an import
	 * into it).
	 */
	edit?: { kind: "fresh" } | LoadedProjectEdit;
	/** The fresh recording's video URL that waits for auto zooms; null: none waits. */
	awaitAutoZooms?: string | null;
	/** The fresh recording's video URL that waits for auto captions; null: none waits. */
	awaitAutoCaptions?: string | null;
	/** How the recording session presents it (null: no session). */
	presentation?: SessionPresentation | null;
	/** Applies a look (the default look for a new recording) before the webcam is attached. */
	applyLook?: () => void;
	/** The webcam fields the source sets (see `webcamFootage`). */
	webcam?: Partial<WebcamSettings>;
	/** Reloads the preview afterwards (the media changed under the same URL). */
	remountPreview?: boolean;
	/** Clears the editor's load error. */
	clearError?: boolean;
};

/** The store setters, reducer actions and refs opening a source uses (all stable). */
type OpenSourceTargets = {
	project: Pick<
		ProjectState,
		| "setVideoSourcePath"
		| "setVideoPath"
		| "setCurrentProjectPath"
		| "setLastSavedSnapshot"
		| "setError"
	>;
	timeline: Pick<
		TimelineState,
		| "startEdit"
		| "clearSelection"
		| "setCursorTelemetry"
		| "setCursorTelemetrySourcePath"
		| "setHasClipSourceAudio"
	>;
	appearance: Pick<AppearanceState, "applySnapshot" | "setAspectRatio" | "patch" | "setWebcam">;
	refs: Pick<EditorSessionRefs, "ids" | "freshZoom" | "freshCaptions" | "history">;
	applySessionPresentation: (session: SessionPresentation | null | undefined) => void;
	remountPreview: () => void;
};

/** The store actions a loaded project's editor state is applied with. */
type LoadedStateTargets = {
	appearance: Pick<AppearanceState, "applySnapshot" | "setAspectRatio">;
	timeline: Pick<TimelineState, "startEdit" | "clearSelection">;
	refs: { ids: EditorIds };
};

/** The store actions that empty the previous source's state. */
type SourceScopedTargets = {
	appearance: Pick<AppearanceState, "patch">;
	timeline: Pick<
		TimelineState,
		| "startEdit"
		| "clearSelection"
		| "setCursorTelemetry"
		| "setCursorTelemetrySourcePath"
		| "setHasClipSourceAudio"
	>;
	refs: {
		ids: EditorIds;
		freshZoom: FreshRecordingAutoZoom;
		freshCaptions: FreshRecordingAutoCaptions;
	};
};

/**
 * Applies a loaded project's editor state: scene, timeline, selection and the next-id
 * counters. `hasExplicitClipRegions` says the file stored a clip list (an empty one means the user
 * deleted all footage, not a legacy project).
 */
function applyLoadedEditorState(
	{ appearance, timeline, refs }: LoadedStateTargets,
	editor: ProjectEditorState,
	hasExplicitClipRegions: boolean,
): void {
	// One step each: the preview never sees a half-applied scene or timeline.
	appearance.applySnapshot(sceneSettingsFromProjectFields(editor));
	appearance.setAspectRatio(editor.aspectRatio);
	// A file without a clip list is laid over the source again once its length is known.
	timeline.startEdit(pickEditTimeline(editor), hasExplicitClipRegions);
	timeline.clearSelection();
	refs.ids.syncFrom(editor);
}

/** Empties everything tied to the previous source so a new recording or video starts clean. */
function clearSourceScopedEditorState({ appearance, timeline, refs }: SourceScopedTargets) {
	// A new recording or imported video starts on the timeline zoom camera.
	appearance.patch("camera", { engine: DEFAULT_ZOOM_ENGINE });
	timeline.startEdit(
		(current) => ({
			...EMPTY_EDIT_TIMELINE,
			// The caption style stays for the next source; captions start off.
			autoCaptionSettings: { ...current.autoCaptionSettings, enabled: false },
		}),
		false,
	);
	timeline.setCursorTelemetry([]);
	timeline.setCursorTelemetrySourcePath(null);
	timeline.setHasClipSourceAudio(false);
	timeline.clearSelection();
	refs.ids.reset();
	refs.freshZoom.resetSource();
	refs.freshCaptions.resetSource();
}

/** Sets up the edit a source opens with: fresh, or the loaded project's. */
function openEdit(
	{ project, timeline, appearance, refs }: OpenSourceTargets,
	edit: NonNullable<OpenSourceRequest["edit"]>,
): void {
	if (edit.kind === "fresh") {
		project.setCurrentProjectPath(null);
		project.setLastSavedSnapshot(null);
		clearSourceScopedEditorState({ appearance, timeline, refs });
		refs.history.reset();
		return;
	}
	project.setCurrentProjectPath(edit.projectPath);
	refs.freshCaptions.awaitRecording(null);
	applyLoadedEditorState(
		{ appearance, timeline, refs },
		edit.editor,
		edit.hasExplicitClipRegions,
	);
	refs.history.reset();
	project.setLastSavedSnapshot(edit.savedSnapshot);
}

/** Makes `request` the open source: one step for every way the editor opens one. */
function openSourceIn(targets: OpenSourceTargets, request: OpenSourceRequest): void {
	const { project, appearance, refs } = targets;
	project.setVideoSourcePath(request.sourcePath);
	project.setVideoPath(request.videoUrl);
	if (request.edit) openEdit(targets, request.edit);
	if (request.awaitAutoZooms !== undefined) refs.freshZoom.awaitRecording(request.awaitAutoZooms);
	if (request.awaitAutoCaptions !== undefined) {
		refs.freshCaptions.awaitRecording(request.awaitAutoCaptions);
	}
	if (request.presentation !== undefined) targets.applySessionPresentation(request.presentation);
	request.applyLook?.();
	const { webcam } = request;
	if (webcam) appearance.setWebcam((previous) => ({ ...previous, ...webcam }));
	if (request.remountPreview) targets.remountPreview();
	if (request.clearError) project.setError(null);
}

/**
 * The store's `openSource` action over its own state (stable: it reads only setters, reducer
 * actions and refs). Every way the editor opens a source goes through it.
 */
export function useOpenSource({
	project,
	timeline,
	appearance,
	refs,
	applySessionPresentation,
	remountPreview,
}: {
	project: ProjectState;
	timeline: TimelineState;
	appearance: AppearanceState;
	refs: EditorSessionRefs;
	applySessionPresentation: OpenSourceTargets["applySessionPresentation"];
	remountPreview: () => void;
}): (request: OpenSourceRequest) => void {
	const { setVideoSourcePath, setVideoPath, setCurrentProjectPath } = project;
	const { setLastSavedSnapshot, setError } = project;
	const { startEdit, clearSelection, setCursorTelemetry, setCursorTelemetrySourcePath } =
		timeline;
	const { setHasClipSourceAudio } = timeline;
	const { applySnapshot, setAspectRatio, patch, setWebcam } = appearance;
	const targets = useMemo<OpenSourceTargets>(
		() => ({
			project: {
				setVideoSourcePath,
				setVideoPath,
				setCurrentProjectPath,
				setLastSavedSnapshot,
				setError,
			},
			timeline: {
				startEdit,
				clearSelection,
				setCursorTelemetry,
				setCursorTelemetrySourcePath,
				setHasClipSourceAudio,
			},
			appearance: { applySnapshot, setAspectRatio, patch, setWebcam },
			refs,
			applySessionPresentation,
			remountPreview,
		}),
		[
			setVideoSourcePath,
			setVideoPath,
			setCurrentProjectPath,
			setLastSavedSnapshot,
			setError,
			startEdit,
			clearSelection,
			setCursorTelemetry,
			setCursorTelemetrySourcePath,
			setHasClipSourceAudio,
			applySnapshot,
			setAspectRatio,
			patch,
			setWebcam,
			refs,
			applySessionPresentation,
			remountPreview,
		],
	);
	return useCallback((request: OpenSourceRequest) => openSourceIn(targets, request), [targets]);
}

/**
 * The store's `rewindPreview` action: stops the preview and starts it over at 0 with a new
 * video element, before another source or project replaces the open one. Stable.
 */
export function useRewindPreview(
	refs: Pick<EditorSessionRefs, "videoPlaybackRef">,
	playback: Pick<
		EditorPlaybackActions,
		"setIsPlaying" | "setCurrentTime" | "setDuration" | "remountPreview"
	>,
): () => void {
	const { videoPlaybackRef } = refs;
	const { setIsPlaying, setCurrentTime, setDuration, remountPreview } = playback;
	return useCallback(() => {
		try {
			videoPlaybackRef.current?.pause();
		} catch {
			/* the preview may be tearing down */
		}
		setIsPlaying(false);
		setCurrentTime(0);
		setDuration(0);
		remountPreview();
	}, [videoPlaybackRef, setIsPlaying, setCurrentTime, setDuration, remountPreview]);
}
