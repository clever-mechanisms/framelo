import type {
	EditTimeline,
	EditTimelineKind,
	EditTimelineState,
	TimelineSource,
} from "./editTimeline";
import { closeClipGaps, resequenceClips } from "./model/clipSequence";
import {
	type ClipRegion,
	clipsToTrims,
	extendAutoFullTrackClip,
	trimsToClips,
} from "./model/clips";
import { foldLegacySpeedRegions } from "./model/speedMigration";

/** A new value for one kind, or an updater called with the current one. */
export type EditTimelineUpdate<K extends EditTimelineKind> =
	| EditTimeline[K]
	| ((current: EditTimeline[K]) => EditTimeline[K]);

/** Some kinds' new values, or an updater called with the whole current timeline. */
export type EditTimelineSnapshot =
	| Partial<EditTimeline>
	| ((current: EditTimeline) => Partial<EditTimeline>);

/** A clip cut in two at a timeline position: both halves replace the target. */
export type ClipSplit = { targetId: string; left: ClipRegion; right: ClipRegion };

export type EditTimelineAction =
	| { type: "applySnapshot"; snapshot: EditTimelineSnapshot }
	| { type: "startEdit"; snapshot: EditTimelineSnapshot; clipsSetUp: boolean }
	| { type: "resequenceClips"; clips: ClipRegion[] }
	| { type: "splitClip"; split: ClipSplit }
	| { type: "initFromSource"; durationMs: number }
	| {
			[K in EditTimelineKind]: { type: "update"; kind: K; value: EditTimelineUpdate<K> };
	  }[EditTimelineKind];

/**
 * New clips keep the recorded-audio settings of the clip they came from (`origins` maps a new id
 * to its origin). Undo can hand a new id out again, so an entry left by an undone edit is dropped.
 */
export function inheritClipAudioSettings(
	current: EditTimeline["sourceAudioTrackSettingsByClip"],
	origins: [newId: string, originId: string][],
): EditTimeline["sourceAudioTrackSettingsByClip"] {
	const next = { ...current };
	for (const [newId, originId] of origins) {
		if (current[originId]) next[newId] = current[originId];
		else delete next[newId];
	}
	return next;
}

function applySnapshot(edit: EditTimeline, snapshot: EditTimelineSnapshot): EditTimeline {
	const values = typeof snapshot === "function" ? snapshot(edit) : snapshot;
	let next = edit;
	for (const kind of Object.keys(values) as EditTimelineKind[]) {
		const value = values[kind];
		if (value === undefined || Object.is(value, edit[kind])) continue;
		if (next === edit) next = { ...edit };
		(next as Record<EditTimelineKind, unknown>)[kind] = value;
	}
	return next;
}

function splitClip(edit: EditTimeline, { targetId, left, right }: ClipSplit): EditTimeline {
	if (!edit.clipRegions.some((clip) => clip.id === targetId)) return edit;
	return {
		...edit,
		clipRegions: edit.clipRegions.flatMap((clip) =>
			clip.id === targetId ? [left, right] : [clip],
		),
		sourceAudioTrackSettingsByClip: inheritClipAudioSettings(
			edit.sourceAudioTrackSettingsByClip,
			[
				[left.id, targetId],
				[right.id, targetId],
			],
		),
	};
}

/**
 * The first clips for a source: a project's clips stay as they are, an old project's trims become
 * clips (and the regions follow the closed gaps), and a new source gets one clip over all of it.
 */
function setUpClips(
	edit: EditTimeline,
	source: TimelineSource,
	durationMs: number,
): EditTimelineState {
	const setUp: TimelineSource = { ...source, clipsSetUp: true };
	if (edit.clipRegions.length > 0) return { edit, source: setUp };
	const laid = trimsToClips(edit.trimRegions, durationMs);
	const initialEdit =
		edit.trimRegions.length === 0
			? { ...edit, clipRegions: laid }
			: { ...edit, ...resequenceClips(edit, laid, closeClipGaps(laid)) };
	if (initialEdit.speedRegions.length > 0) {
		const folded = foldLegacySpeedRegions(
			initialEdit,
			initialEdit.clipRegions,
			initialEdit.speedRegions,
		);
		return {
			edit: {
				...initialEdit,
				clipRegions: folded.clipRegions,
				zoomRegions: folded.zoomRegions,
				annotationRegions: folded.annotationRegions,
				audioRegions: folded.audioRegions,
				speedRegions: folded.speedRegions,
				sourceAudioTrackSettingsByClip: inheritClipAudioSettings(
					initialEdit.sourceAudioTrackSettingsByClip,
					folded.clipIdOrigins,
				),
			},
			source: setUp,
		};
	}
	if (edit.trimRegions.length === 0) {
		return {
			edit: initialEdit,
			source: { ...setUp, autoFullTrackClip: { id: laid[0].id, endMs: durationMs } },
		};
	}
	return {
		edit: initialEdit,
		source: setUp,
	};
}

/** The automatic clip over a whole new source grows with a source that grows (a live recording). */
function extendAutoClip(
	edit: EditTimeline,
	source: TimelineSource,
	durationMs: number,
): EditTimelineState {
	const auto = source.autoFullTrackClip;
	const extended =
		auto && extendAutoFullTrackClip(edit.clipRegions, auto.id, auto.endMs, durationMs);
	if (!extended) return { edit, source };
	return {
		edit: { ...edit, clipRegions: extended },
		source: { ...source, autoFullTrackClip: { id: auto.id, endMs: durationMs } },
	};
}

/** The timeline over a source of `durationMs` (0 while unknown). */
function initFromSource(state: EditTimelineState, durationMs: number): EditTimelineState {
	const source =
		state.source.durationMs === durationMs ? state.source : { ...state.source, durationMs };
	if (durationMs <= 0) return source === state.source ? state : { ...state, source };
	const next = source.clipsSetUp
		? extendAutoClip(state.edit, source, durationMs)
		: setUpClips(state.edit, source, durationMs);
	return next.edit === state.edit && next.source === state.source ? state : next;
}

function withEdit(state: EditTimelineState, edit: EditTimeline): EditTimelineState {
	return edit === state.edit ? state : { ...state, edit };
}

function reduce(state: EditTimelineState, action: EditTimelineAction): EditTimelineState {
	const { edit } = state;
	switch (action.type) {
		case "update": {
			const current = edit[action.kind];
			const value =
				typeof action.value === "function"
					? (action.value as (current: unknown) => unknown)(current)
					: action.value;
			return Object.is(value, current)
				? state
				: withEdit(state, { ...edit, [action.kind]: value });
		}
		case "applySnapshot":
			return withEdit(state, applySnapshot(edit, action.snapshot));
		case "startEdit":
			return {
				edit: applySnapshot(edit, action.snapshot),
				source: { ...state.source, clipsSetUp: action.clipsSetUp, autoFullTrackClip: null },
			};
		case "resequenceClips":
			return withEdit(state, {
				...edit,
				...resequenceClips(edit, edit.clipRegions, action.clips),
			});
		case "splitClip":
			return withEdit(state, splitClip(edit, action.split));
		case "initFromSource":
			return initFromSource(state, action.durationMs);
	}
}

/** The trims always say which source ranges the clips leave out, once the source length is known. */
function withTrims(previous: EditTimelineState, next: EditTimelineState): EditTimelineState {
	const { edit, source } = next;
	if (
		(edit.clipRegions === previous.edit.clipRegions &&
			source.durationMs === previous.source.durationMs) ||
		source.durationMs <= 0 ||
		edit.clipRegions.length === 0
	) {
		return next;
	}
	return {
		...next,
		edit: { ...edit, trimRegions: clipsToTrims(edit.clipRegions, source.durationMs) },
	};
}

/**
 * Timeline state for the editor. A kind keeps its object until an action hands it a different
 * one, so consumers keyed on one kind (a region list) skip edits to the others:
 * - `applySnapshot` replaces every kind the snapshot names in one step (undo/redo, cuts);
 * - `startEdit` does too and starts the clip setup over (project load, new source, import);
 * - `update` replaces one kind (an updater can return the current value to keep it);
 * - `resequenceClips` replaces the clips and ripples the zoom, annotation and audio regions;
 * - `splitClip` splits one clip, both halves keeping its recorded-audio settings;
 * - `initFromSource` records the source length and sets up or grows the clips over it.
 * Whatever changes the clips or the source length recomputes the trims.
 */
export function editTimelineReducer(
	state: EditTimelineState,
	action: EditTimelineAction,
): EditTimelineState {
	return withTrims(state, reduce(state, action));
}
