import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { SmartZoomRegion } from "@/lib/scene/camera/smartZoomTypes";
import { EditorIds } from "@/lib/scene/editorIds";
import { FreshRecordingAutoZoom } from "../state/freshRecordingAutoZoom";
import type { UpdateEditTimeline } from "../state/useTimelineState";
import { installMinimalDom } from "../testing/minimalDom";
import type { TimelineSelection } from "../timeline/core/timelineSelection";
import { useZoomRegionCommands } from "./useZoomRegionCommands";

const store = vi.hoisted(() => ({
	zoomRegions: [] as SmartZoomRegion[],
	selection: null as TimelineSelection,
}));
const readLatest = vi.hoisted(() => () => ({
	timeline: { edit: store, selection: store.selection },
}));
vi.mock("../state/editorStore", () => ({
	useEditorRefs: () => ({ readLatest }),
}));
function commands(selectedZoomId: string | null, initial: SmartZoomRegion[] = []) {
	store.zoomRegions = initial;
	store.selection = selectedZoomId ? { kind: "zoom", id: selectedZoomId } : null;
	const select = vi.fn(),
		ids = new EditorIds(),
		freshZoom = new FreshRecordingAutoZoom();
	ids.syncFrom(store);
	freshZoom.awaitRecording("video");
	const update = vi.fn((_key: string, fn: (v: SmartZoomRegion[]) => SmartZoomRegion[]) => {
		store.zoomRegions = fn(store.zoomRegions);
	});
	let result!: ReturnType<typeof useZoomRegionCommands>;
	function Probe() {
		result = useZoomRegionCommands({
			ids,
			freshZoom,
			videoPath: "video",
			selectedZoomId,
			select,
			setActiveEffectSection: vi.fn(),
			update: update as UpdateEditTimeline,
		});
		return null;
	}
	renderToStaticMarkup(createElement(Probe));
	return { result, update, select, freshZoom };
}
const span = { start: 100, end: 1600 },
	focus = { cx: 0.2, cy: 0.8 };
it("tags created regions, chooses the closest legacy depth and preserves tracking mode", () => {
	const { result, select, freshZoom } = commands(null);
	result.handleZoomAdded(span);
	result.handleZoomSuggested(span, focus, {
		scale: 3.3,
		visualOutcome: "localRemoteResult",
		targetRect: { x: 0.1, y: 0.6, width: 0.2, height: 0.4 },
	});
	expect(select).toHaveBeenCalledWith("zoom", "zoom-1");
	expect(store.zoomRegions).toMatchObject([
		{ source: "manual", mode: "auto", depth: 3 },
		{
			source: "auto",
			mode: "manual",
			scale: 3.3,
			depth: 5,
			visualOutcome: "localRemoteResult",
		},
	]);
	expect(freshZoom.isAwaiting("video")).toBe(false);
});
it.each([
	"span",
	"focus",
	"mode",
	"depth",
	"scale",
] as const)("pins a suggested region after editing %s", (kind) => {
	const { result } = commands("zoom-1");
	result.handleZoomSuggested(span, focus);
	const edits = {
		span: () => result.handleZoomSpanChange("zoom-1", { start: 1, end: 100 }),
		focus: () => result.handleZoomFocusChange("zoom-1", { cx: 2, cy: -1 }),
		mode: () => result.handleZoomModeChange("manual"),
		depth: () => result.handleZoomDepthChange(4),
		scale: () => result.handleZoomScaleChange(8),
	};
	edits[kind]();
	expect(store.zoomRegions[0].source).toBe("manual");
	if (kind === "focus") expect(store.zoomRegions[0].focus).toEqual({ cx: 1, cy: 0 });
	if (kind === "depth") expect(store.zoomRegions[0]).toMatchObject({ scale: 2.2, depth: 4 });
	if (kind === "scale") expect(store.zoomRegions[0]).toMatchObject({ scale: 5, depth: 6 });
});
it("atomically replaces automatic regions, preserves legacy/manual regions and clears a removed selection", () => {
	const legacy: SmartZoomRegion = { id: "old", startMs: 0, endMs: 100, depth: 3, focus };
	const { result, update, select } = commands("zoom-1", [legacy]);
	result.handleZoomSuggested(span, focus);
	result.handleZoomAdded({ start: 4000, end: 5000 });
	const manual = store.zoomRegions[2];
	update.mockClear();
	select.mockClear();
	result.handleReplaceAutoZooms([
		{ ...span, focus, scale: 2 },
		{ start: 4050, end: 5000, focus },
	]);
	expect(update).toHaveBeenCalledTimes(1);
	expect(store.zoomRegions).toHaveLength(3);
	expect(store.zoomRegions[0]).toBe(legacy);
	expect(store.zoomRegions[1]).toBe(manual);
	expect(store.zoomRegions[2]).toMatchObject({ id: "zoom-3", source: "auto", scale: 2 });
	expect(select).toHaveBeenCalledWith("zoom", null);
});

it("keeps handleReplaceAutoZooms referentially stable across selectedZoomId changes", () => {
	const dom = installMinimalDom();
	const root = createRoot(dom.container as unknown as HTMLElement);
	const select = vi.fn();
	const ids = new EditorIds();
	const freshZoom = new FreshRecordingAutoZoom();
	const update = vi.fn() as unknown as UpdateEditTimeline;
	const setActiveEffectSection = vi.fn();
	let latest!: ReturnType<typeof useZoomRegionCommands>;
	function Probe({ selectedZoomId }: { selectedZoomId: string | null }) {
		latest = useZoomRegionCommands({
			ids,
			freshZoom,
			videoPath: "video",
			selectedZoomId,
			select,
			setActiveEffectSection,
			update,
		});
		return null;
	}
	try {
		act(() => root.render(createElement(Probe, { selectedZoomId: null })));
		const firstReplace = latest.handleReplaceAutoZooms;
		act(() => root.render(createElement(Probe, { selectedZoomId: "zoom-1" })));
		expect(latest.handleReplaceAutoZooms).toBe(firstReplace);
	} finally {
		act(() => root.unmount());
		dom.cleanup();
	}
});
