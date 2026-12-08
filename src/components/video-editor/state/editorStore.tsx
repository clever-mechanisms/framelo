import {
	type Context,
	createContext,
	type ReactNode,
	useContext,
	useLayoutEffect,
	useMemo,
	useRef,
} from "react";
import type { SceneSettingsGroup } from "@/lib/scene/sceneSettings";
import type { SessionPresentation } from "../../../../shared/ipc/types";
import type { EditorPreferences } from "../presets/editorPreferences";
import { type OpenSourceRequest, useOpenSource, useRewindPreview } from "./openSource";
import {
	type AppearanceState,
	type SceneGroupProp,
	useAppearanceState,
} from "./useAppearanceState";
import {
	type EditorPlayback,
	type EditorPlaybackActions,
	type EditorPreview,
	type EditorSession,
	type EditorSessionRefs,
	useEditorPlaybackState,
	useEditorSessionState,
} from "./useEditorSessionState";
import { type ProjectState, useProjectState } from "./useProjectState";
import { type TimelineState, useTimelineState } from "./useTimelineState";

/** The store's state as it was at the last commit (async flows check it after an await). */
export type EditorStateSnapshot = {
	project: ProjectState;
	timeline: TimelineState;
	appearance: AppearanceState;
	playback: EditorPlayback;
};

/**
 * What never changes while the editor is open: the element refs, dialog requests, the id
 * allocator, the fresh recording auto zoom, the preferences the session started with, and the
 * store's own actions. Reading it never re-renders a component.
 */
export type EditorRefs = EditorSessionRefs &
	EditorPlaybackActions & {
		/** Shows a recording session as it asks (cursor overlay, native capture notice). */
		applySessionPresentation: (session: SessionPresentation | null | undefined) => void;
		/** The state at the last commit, for async flows that must notice a change meanwhile. */
		readLatest: () => EditorStateSnapshot;
		/** Makes a source the open one, with its edit, webcam and presentation (`openSource.ts`). */
		openSource: (request: OpenSourceRequest) => void;
		/** Stops the preview and starts it over at 0 with a new video element. */
		rewindPreview: () => void;
	};

/*
 * The editor's state, one context per concern: the project, the timeline edit, the scene
 * settings (appearance), the editing session, playback, the preview element, and the stable
 * refs and actions. Each
 * value is a new object only when its own state changes, so a component reading one context
 * skips the others' edits; the refs never change.
 */
const EditorProjectContext = createContext<ProjectState | null>(null);
const EditorTimelineContext = createContext<TimelineState | null>(null);
const EditorAppearanceContext = createContext<AppearanceState | null>(null);
const EditorSessionContext = createContext<EditorSession | null>(null);
const EditorPlaybackContext = createContext<EditorPlayback | null>(null);
const EditorPreviewContext = createContext<EditorPreview | null>(null);
const EditorRefsContext = createContext<EditorRefs | null>(null);

function useRequiredContext<T>(context: Context<T | null>, name: string): T {
	const value = useContext(context);
	if (value === null) throw new Error(`${name} needs an EditorStoreProvider above it`);
	return value;
}

/** The open project (source, file, saved snapshot, library). */
export function useEditorProject(): ProjectState {
	return useRequiredContext(EditorProjectContext, "useEditorProject");
}

/** The timeline edit, its selection and the source-audio bookkeeping. */
export function useEditorTimeline(): TimelineState {
	return useRequiredContext(EditorTimelineContext, "useEditorTimeline");
}

/** The scene settings, the aspect ratio and the appearance state next to them. */
export function useEditorAppearance(): AppearanceState {
	return useRequiredContext(EditorAppearanceContext, "useEditorAppearance");
}

/** The session presentation, the whisper model and the open inspector tab. */
export function useEditorSession(): EditorSession {
	return useRequiredContext(EditorSessionContext, "useEditorSession");
}

/** Whether the preview plays and its volume (changes on play and pause). */
export function useEditorPlayback(): EditorPlayback {
	return useRequiredContext(EditorPlaybackContext, "useEditorPlayback");
}

/** The preview element's source length, version and readiness. */
export function useEditorPreview(): EditorPreview {
	return useRequiredContext(EditorPreviewContext, "useEditorPreview");
}

/** The stable refs, dialog requests and store actions (never a new object). */
export function useEditorRefs(): EditorRefs {
	return useRequiredContext(EditorRefsContext, "useEditorRefs");
}

/** Whether the cursor shows: the recording session can hide it until the user picks. */
export function useEffectiveShowCursor(): boolean {
	const { sessionShowCursorOverride } = useEditorSession();
	const { show } = useEditorAppearance().settings.cursor;
	return sessionShowCursorOverride ?? show;
}

/** One scene settings group as the inspector edits it: its value and a patch for it. */
export function useSceneGroup<G extends SceneSettingsGroup>(group: G): SceneGroupProp<G> {
	const { settings, groupChanges } = useEditorAppearance();
	const value = settings[group];
	const onChange = groupChanges[group];
	return useMemo(() => ({ value, onChange }), [value, onChange]);
}

/** Holds the editor's state for everything below it. */
export function EditorStoreProvider({
	initialPreferences,
	children,
}: {
	/** The editor preferences read when the editor opened. */
	initialPreferences: EditorPreferences;
	children: ReactNode;
}) {
	const timeline = useTimelineState();
	const project = useProjectState();
	const appearance = useAppearanceState(initialPreferences);
	const {
		session,
		refs: sessionRefs,
		applySessionPresentation,
	} = useEditorSessionState(initialPreferences);
	const { playback, preview, actions: playbackActions } = useEditorPlaybackState();
	const latest = useRef<EditorStateSnapshot>({ project, timeline, appearance, playback });
	useLayoutEffect(() => {
		latest.current = { project, timeline, appearance, playback };
	}, [project, timeline, appearance, playback]);
	const openSource = useOpenSource({
		project,
		timeline,
		appearance,
		refs: sessionRefs,
		applySessionPresentation,
		remountPreview: playbackActions.remountPreview,
	});
	const rewindPreview = useRewindPreview(sessionRefs, playbackActions);
	const refs = useMemo<EditorRefs>(
		() => ({
			...sessionRefs,
			...playbackActions,
			applySessionPresentation,
			readLatest: () => latest.current,
			openSource,
			rewindPreview,
		}),
		[sessionRefs, playbackActions, applySessionPresentation, openSource, rewindPreview],
	);
	return (
		<EditorStoreValues
			project={project}
			timeline={timeline}
			appearance={appearance}
			session={session}
			playback={playback}
			preview={preview}
			refs={refs}
		>
			{children}
		</EditorStoreValues>
	);
}

/** Provides built store values: the store's own, or a test's stand-ins. */
export function EditorStoreValues({
	project,
	timeline,
	appearance,
	session,
	playback,
	preview,
	refs,
	children,
}: {
	project: ProjectState;
	timeline: TimelineState;
	appearance: AppearanceState;
	session: EditorSession;
	playback: EditorPlayback;
	preview: EditorPreview;
	refs: EditorRefs;
	children: ReactNode;
}) {
	return (
		<EditorRefsContext.Provider value={refs}>
			<EditorProjectContext.Provider value={project}>
				<EditorTimelineContext.Provider value={timeline}>
					<EditorAppearanceContext.Provider value={appearance}>
						<EditorSessionContext.Provider value={session}>
							<EditorPreviewContext.Provider value={preview}>
								<EditorPlaybackContext.Provider value={playback}>
									{children}
								</EditorPlaybackContext.Provider>
							</EditorPreviewContext.Provider>
						</EditorSessionContext.Provider>
					</EditorAppearanceContext.Provider>
				</EditorTimelineContext.Provider>
			</EditorProjectContext.Provider>
		</EditorRefsContext.Provider>
	);
}
