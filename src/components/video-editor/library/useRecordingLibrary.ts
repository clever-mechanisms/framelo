import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import type { EditorIds } from "@/lib/scene/editorIds";
import { packClipSequence, resequenceClips } from "@/lib/scene/model/clipSequence";
import { type ClipRegion, sortClipRegions } from "@/lib/scene/model/clips";
import { clampFocusToDepth, DEFAULT_ZOOM_DEPTH, type ZoomRegion } from "@/lib/scene/model/zoom";
import type { RecordingLibraryEntry } from "@/types/recordingLibrary";
import {
	type EditorRefs,
	type EditorStateSnapshot,
	useEditorProject,
	useEditorRefs,
} from "../state/editorStore";
import type { AppearanceState } from "../state/useAppearanceState";
import { buildInteractionZoomSuggestions } from "../timeline/zoomSuggestionUtils";

/** The store at the last commit and its stable refs (an import reads it again after each await). */
type EditorState = EditorStateSnapshot & { refs: EditorRefs };

type ImportRecordingResult = Awaited<ReturnType<typeof window.electronAPI.importRecording>>;
type ImportedMedia = Extract<ImportRecordingResult, { success: true }>["value"];
type WebcamSettings = AppearanceState["settings"]["webcam"];

/** Where an import of several recordings stands after each one. */
interface ImportProgress {
	sequence: ClipRegion[];
	media: ImportedMedia | undefined;
	webcam: WebcamSettings;
	sourcePath: string;
	insertAt: number;
	addedZooms: ZoomRegion[];
	id: string;
	completed: number;
}

const PROJECT_CHANGED_MESSAGE = "The project changed while importing. Add the recordings again.";

function assertSameProject(state: EditorState, source: string): void {
	if (state.project.videoSourcePath !== source) throw new Error(PROJECT_CHANGED_MESSAGE);
}

/** Paths still in the listed recordings; a selection drops the ones that went away. */
function keepListedPaths(previous: Set<string>, entries: RecordingLibraryEntry[]): Set<string> {
	const listed = new Set(entries.map((entry) => entry.path));
	return new Set([...previous].filter((path) => listed.has(path)));
}

/** The sequence with an imported clip inserted at `insertAt`, existing clips pinned to their source. */
function withImportedClip(
	sequence: ClipRegion[],
	insertAt: number,
	id: string,
	media: ImportedMedia,
): ClipRegion[] {
	const next = sequence.map((clip) => ({
		...clip,
		sourceMinMs: clip.sourceMinMs ?? 0,
		sourceMaxMs: clip.sourceMaxMs ?? media.sourceStartMs,
	}));
	next.splice(insertAt, 0, {
		id,
		startMs: 0,
		endMs: media.durationMs,
		sourceStartMs: media.sourceStartMs,
		sourceMinMs: media.sourceStartMs,
		sourceMaxMs: media.sourceStartMs + media.durationMs,
		speed: 1,
	});
	return packClipSequence(next);
}

/** Auto zooms for an imported recording's cursor activity, placed at its clip's `offset`. */
async function suggestImportZooms(
	media: ImportedMedia,
	offset: number,
	ids: EditorIds,
): Promise<ZoomRegion[]> {
	const telemetry = await window.electronAPI.getCursorTelemetry(media.path);
	const start = media.sourceStartMs;
	const duration = media.durationMs;
	const samples = telemetry.success ? telemetry.samples : [];
	const suggestions = buildInteractionZoomSuggestions({
		cursorTelemetry: samples
			.filter((point) => point.timeMs >= start && point.timeMs < start + duration)
			.map((point) => ({ ...point, timeMs: point.timeMs - start })),
		totalMs: duration,
		defaultDurationMs: Math.min(1000, duration),
		reservedSpans: [],
	}).suggestions;
	return suggestions.map((zoom) => ({
		id: ids.next("zoom"),
		startMs: offset + zoom.start,
		endMs: offset + zoom.end,
		depth: DEFAULT_ZOOM_DEPTH,
		focus: clampFocusToDepth(zoom.focus, DEFAULT_ZOOM_DEPTH),
		mode: "auto" as const,
	}));
}

/**
 * Imports one recording into the project's media and the clip sequence. False when the import
 * was cancelled (stop importing); throws when it failed or the project changed meanwhile.
 */
async function importIntoSequence(
	progress: ImportProgress,
	path: string,
	{
		initial,
		source,
		current,
		cancelled,
	}: {
		initial: EditorState;
		source: string;
		current: () => EditorState;
		cancelled: { current: boolean };
	},
): Promise<boolean> {
	const result = await window.electronAPI.importRecording(
		progress.sourcePath,
		path,
		progress.webcam,
	);
	if (!result.success) {
		if (cancelled.current) return false;
		throw new Error(result.error);
	}
	progress.completed++;
	assertSameProject(current(), source);
	const media = result.value;
	progress.media = media;
	progress.sourcePath = media.path;
	if (media.webcam) progress.webcam = { ...progress.webcam, ...media.webcam, enabled: true };
	const id = initial.refs.ids.next("clip");
	progress.id = id;
	progress.sequence = withImportedClip(progress.sequence, progress.insertAt++, id, media);
	if (current().appearance.autoApplyFreshRecordingAutoZooms) {
		const offset = progress.sequence.find((clip) => clip.id === id)!.startMs;
		progress.addedZooms.push(...(await suggestImportZooms(media, offset, initial.refs.ids)));
	}
	return true;
}

/** Switches the editor to the imported media and the new clip sequence, keeping edits in place. */
function showImportedSequence(
	{ timeline, refs }: EditorState,
	progress: ImportProgress,
	media: ImportedMedia,
	before: ClipRegion[],
): void {
	const { sequence, id, addedZooms, webcam } = progress;
	refs.setCurrentTime((sequence.find((clip) => clip.id === id)?.startMs ?? 0) / 1000);
	refs.setDuration(media.totalDurationMs / 1000);
	// The imported clips are the sequence now: no setup over the new media.
	timeline.startEdit((current) => {
		const edit = resequenceClips(current, before, sequence);
		return { ...edit, zoomRegions: [...edit.zoomRegions, ...addedZooms] };
	}, true);
	timeline.select("clip", id);
	// The merged media replaces the source; the project and its edit stay.
	refs.openSource({
		sourcePath: media.path,
		videoUrl: media.url,
		webcam: media.webcam ? { ...webcam, enabled: true } : undefined,
		remountPreview: true,
	});
}

/** Drops the temporary copies an import left behind, keeping the media now in use. */
async function cleanUpImports(retainedSource: string | null): Promise<void> {
	try {
		const cleanup = await window.electronAPI.finishRecordingImport(retainedSource!, true);
		if (!cleanup.success) console.warn("Could not clean up temporary imports", cleanup.error);
	} catch (error) {
		console.warn("Could not clean up temporary imports", error);
	}
}

/** The Videos library panel: the recordings on disk and importing them into the timeline. */
export function useRecordingLibrary() {
	const { videoSourcePath } = useEditorProject();
	const refs = useEditorRefs();
	const [open, setOpen] = useState(false);
	const [entries, setEntries] = useState<RecordingLibraryEntry[]>([]);
	const [selected, setSelected] = useState<Set<string>>(new Set());
	const [loading, setLoading] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [removed, setRemoved] = useState<string[][]>([]);
	const lock = useRef(false);
	const current = (): EditorState => ({ ...refs.readLatest(), refs });
	const refresh = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const result = await window.electronAPI.listRecordings();
			if (!result.success) throw new Error(result.error);
			setEntries(result.value);
			setSelected((previous) => keepListedPaths(previous, result.value));
		} catch (error) {
			setError(String(error));
		} finally {
			setLoading(false);
		}
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: opening another project resets the media-server access list.
	useEffect(() => {
		if (open) void refresh();
	}, [open, refresh, videoSourcePath]);
	// The after-recording card adds and deletes recordings while the library may be open.
	useEffect(() => {
		if (!open) return;
		return window.electronAPI.onRecordingLibraryChanged(() => void refresh());
	}, [open, refresh]);
	const remove = async (paths: string[]) => {
		if (lock.current || !paths.length) return;
		lock.current = true;
		setBusy(true);
		try {
			const result = await window.electronAPI.setRecordingsRemoved(paths, true);
			if (!result.success) throw new Error(result.error);
			setRemoved([paths]);
			setEntries((previous) => previous.filter((entry) => !paths.includes(entry.path)));
			setSelected(new Set());
		} catch (error) {
			toast.error(`Could not remove videos: ${String(error)}`);
		} finally {
			lock.current = false;
			setBusy(false);
		}
	};
	const undo = async () => {
		const paths = removed.at(-1);
		if (lock.current || !paths) return;
		lock.current = true;
		setBusy(true);
		try {
			const result = await window.electronAPI.setRecordingsRemoved(paths, false);
			if (!result.success) throw new Error(result.error);
			setRemoved((previous) => previous.slice(0, -1));
			await refresh();
		} catch (error) {
			toast.error(`Could not restore videos: ${String(error)}`);
		} finally {
			lock.current = false;
			setBusy(false);
		}
	};
	const [importing, setImporting] = useState(false);
	const cancelled = useRef(false);
	const [cancelling, setCancelling] = useState(false);
	const cancelImport = async () => {
		cancelled.current = true;
		setCancelling(true);
		try {
			await window.electronAPI.cancelRecordingImport();
		} catch (error) {
			toast.error(`Could not stop import processing: ${String(error)}`);
		}
	};
	const addToTimeline = async (paths: string | string[], index?: number) => {
		const source = current().project.videoSourcePath;
		let retainedSource = source;
		if (lock.current || !source) return;
		lock.current = true;
		cancelled.current = false;
		setCancelling(false);
		setImporting(true);
		refs.videoPlaybackRef.current?.pause();
		refs.setIsPlaying(false);
		try {
			const initial = current();
			const before = sortClipRegions(initial.timeline.edit.clipRegions);
			const progress: ImportProgress = {
				sequence: before,
				media: undefined,
				webcam: initial.appearance.settings.webcam,
				sourcePath: source,
				insertAt: Math.min(before.length, Math.max(0, index ?? before.length)),
				addedZooms: [],
				id: "",
				completed: 0,
			};
			for (const path of new Set(typeof paths === "string" ? [paths] : paths)) {
				if (cancelled.current) break;
				const imported = await importIntoSequence(progress, path, {
					initial,
					source,
					current,
					cancelled,
				});
				if (!imported) break;
			}
			const media = progress.media;
			if (!media) return;
			const state = current();
			assertSameProject(state, source);
			// Prepare cleanup while retaining rollback ownership until the project check passes.
			const prepared = await window.electronAPI.finishRecordingImport(media.path);
			if (!prepared.success)
				throw new Error(prepared.error || "Could not finalize imported media");
			assertSameProject(current(), source);
			// Send acceptance before synchronous project state updates; no await can switch projects here.
			window.electronAPI
				.finishRecordingImport(media.path, true)
				.catch((error) => console.warn("Could not accept imported media", error));
			showImportedSequence(state, progress, media, before);
			retainedSource = media.path;
			toast.success(
				progress.completed === 1
					? "Video added to timeline"
					: `${progress.completed} videos added to timeline`,
			);
		} catch (error) {
			if (!cancelled.current) toast.error(`Could not add video: ${String(error)}`);
		} finally {
			await cleanUpImports(retainedSource);
			lock.current = false;
			setImporting(false);
			setCancelling(false);
		}
	};
	return {
		open,
		setOpen,
		entries,
		selected,
		setSelected,
		loading,
		busy,
		error,
		refresh,
		remove,
		undo,
		canUndo: removed.length > 0,
		importing,
		cancelling,
		cancelImport,
		addToTimeline,
	};
}
