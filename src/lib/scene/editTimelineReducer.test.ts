import { describe, expect, it } from "vitest";
import {
	type EditTimeline,
	type EditTimelineState,
	EMPTY_EDIT_TIMELINE,
	EMPTY_EDIT_TIMELINE_STATE,
} from "./editTimeline";
import { editTimelineReducer } from "./editTimelineReducer";
import type { ClipRegion } from "./model/clips";

const clip = (id: string, startMs: number, endMs: number): ClipRegion => ({
	id,
	startMs,
	endMs,
	speed: 1,
});

function stateOf(edit: Partial<EditTimeline>, durationMs = 0): EditTimelineState {
	return {
		edit: { ...EMPTY_EDIT_TIMELINE, ...edit },
		source: { durationMs, clipsSetUp: true, autoFullTrackClip: null },
	};
}

const base = stateOf({
	clipRegions: [clip("clip-1", 0, 1_000)],
	zoomRegions: [{ id: "zoom-1", startMs: 0, endMs: 500, depth: 2, focus: { cx: 0.5, cy: 0.5 } }],
});

describe("editTimelineReducer", () => {
	it("updates one kind and keeps the identity of the others", () => {
		const next = editTimelineReducer(base, {
			type: "update",
			kind: "zoomRegions",
			value: (current) => current.filter((region) => region.id !== "zoom-1"),
		});
		expect(next.edit.zoomRegions).toEqual([]);
		expect(next.edit.clipRegions).toBe(base.edit.clipRegions);
		expect(next.edit.autoCaptions).toBe(base.edit.autoCaptions);
		expect(next.source).toBe(base.source);
	});

	it("returns the same state when an update keeps the value", () => {
		expect(
			editTimelineReducer(base, { type: "update", kind: "clipRegions", value: (c) => c }),
		).toBe(base);
		expect(editTimelineReducer(base, { type: "applySnapshot", snapshot: {} })).toBe(base);
	});

	it("applies a snapshot in one step, replacing only the kinds it names with new values", () => {
		const clipRegions = [clip("clip-2", 0, 2_000)];
		const next = editTimelineReducer(base, {
			type: "applySnapshot",
			snapshot: (current) => ({ clipRegions, zoomRegions: current.zoomRegions }),
		});
		expect(next.edit.clipRegions).toBe(clipRegions);
		expect(next.edit.zoomRegions).toBe(base.edit.zoomRegions);
		expect(next.edit.annotationRegions).toBe(base.edit.annotationRegions);
	});

	it("keeps the trims in step with the clips once the source length is known", () => {
		const known = stateOf({ clipRegions: [clip("clip-1", 0, 1_000)] }, 2_000);
		const next = editTimelineReducer(known, {
			type: "update",
			kind: "clipRegions",
			value: [{ ...clip("clip-1", 0, 500), sourceStartMs: 500 }],
		});
		expect(next.edit.trimRegions).toMatchObject([
			{ startMs: 0, endMs: 500 },
			{ startMs: 1_000, endMs: 2_000 },
		]);
		const unknown = stateOf({ trimRegions: [{ id: "trim-9", startMs: 0, endMs: 10 }] });
		const loaded = editTimelineReducer(unknown, {
			type: "applySnapshot",
			snapshot: { clipRegions: [clip("clip-1", 0, 1_000)] },
		});
		expect(loaded.edit.trimRegions).toBe(unknown.edit.trimRegions);
	});
});

describe("initFromSource", () => {
	const pending = (edit: Partial<EditTimeline>): EditTimelineState => ({
		edit: { ...EMPTY_EDIT_TIMELINE, ...edit },
		source: { ...EMPTY_EDIT_TIMELINE_STATE.source },
	});

	it("lays one clip over a new source and grows it while the source grows", () => {
		const laid = editTimelineReducer(pending({}), {
			type: "initFromSource",
			durationMs: 1_000,
		});
		expect(laid.edit.clipRegions).toEqual([clip("clip-1", 0, 1_000)]);
		expect(laid.source).toEqual({
			durationMs: 1_000,
			clipsSetUp: true,
			autoFullTrackClip: { id: "clip-1", endMs: 1_000 },
		});
		const grown = editTimelineReducer(laid, { type: "initFromSource", durationMs: 3_000 });
		expect(grown.edit.clipRegions).toEqual([clip("clip-1", 0, 3_000)]);
		expect(grown.source.autoFullTrackClip).toEqual({ id: "clip-1", endMs: 3_000 });
	});

	it("waits for the source length, then turns an old project's trims into clips", () => {
		const state = pending({ trimRegions: [{ id: "trim-1", startMs: 1_000, endMs: 2_000 }] });
		expect(editTimelineReducer(state, { type: "initFromSource", durationMs: 0 })).toBe(state);
		const next = editTimelineReducer(state, { type: "initFromSource", durationMs: 3_000 });
		expect(next.edit.clipRegions).toEqual([
			clip("clip-1", 0, 1_000),
			{ ...clip("clip-2", 1_000, 2_000), sourceStartMs: 2_000 },
		]);
		expect(next.source.autoFullTrackClip).toBeNull();
	});

	it("keeps the clips a loaded project brings and does not grow them", () => {
		const loaded = editTimelineReducer(pending({}), {
			type: "startEdit",
			snapshot: { clipRegions: [clip("clip-4", 0, 1_000)] },
			clipsSetUp: true,
		});
		const next = editTimelineReducer(loaded, { type: "initFromSource", durationMs: 5_000 });
		expect(next.edit.clipRegions).toBe(loaded.edit.clipRegions);
		expect(next.source.durationMs).toBe(5_000);
	});
});
