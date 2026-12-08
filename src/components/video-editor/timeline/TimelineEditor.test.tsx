import type { Range } from "dnd-timeline";
import { act, createRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMinimalDom } from "../testing/minimalDom";
import { editorPlayheadStore } from "../videoPlayback/playheadStore";
import type { TimelineToolbar } from "./components/toolbar/TimelineToolbar";
import type TimelineCanvas from "./components/viewport/TimelineCanvas";
import { calculateTimelineScale } from "./core/time";
import { getRangeForTimelineZoomLevel } from "./core/timelineZoom";
import TimelineEditor, {
	type TimelineEditorHandle,
	type TimelineEditorProps,
} from "./TimelineEditor";

type ToolbarProps = Parameters<typeof TimelineToolbar>[0];
type CanvasProps = Parameters<typeof TimelineCanvas>[0];

// The heavy children (dnd-timeline, HeroUI, canvases) are replaced by probes that count
// renders and keep the latest props; TimelineEditor itself and its hooks are real.
const probes = vi.hoisted(() => ({
	canvasRenders: 0,
	toolbar: null as ToolbarProps | null,
	canvas: null as CanvasProps | null,
	range: null as Range | null,
}));

vi.mock("@/contexts/I18nContext", () => {
	const t = (key: string, fallback?: string) => fallback ?? key;
	return { useScopedT: () => t };
});

vi.mock("@/contexts/ShortcutsContext", async () => {
	const { DEFAULT_SHORTCUTS } =
		await vi.importActual<typeof import("@/lib/shortcuts")>("@/lib/shortcuts");
	const value = { shortcuts: DEFAULT_SHORTCUTS };
	return { useShortcuts: () => value };
});

vi.mock("./components/toolbar/TimelineToolbar", () => ({
	TimelineToolbar: (props: ToolbarProps) => {
		probes.toolbar = props;
		return null;
	},
}));

vi.mock("./components/viewport/TimelineCanvas", () => ({
	default: (props: CanvasProps) => {
		probes.canvasRenders += 1;
		probes.canvas = props;
		return null;
	},
}));

vi.mock("./components/wrapper/TimelineWrapper", () => ({
	default: ({ children, range }: { children: ReactNode; range: Range }) => {
		probes.range = range;
		return children;
	},
}));

vi.mock("./components/help/CuttingHelpDialog", () => ({ CuttingHelpDialog: () => null }));
vi.mock("./components/markers/KeyframeMarkers", () => ({ default: () => null }));

vi.mock("./hooks/useTimelineAudioPeaks", () => {
	const settled = { peaks: null, settled: true };
	return { useTimelineAudioPeaks: () => settled };
});

vi.mock("./hooks/useSourceAudioPresence", () => {
	const settled = { presence: "absent", settled: true };
	return { useSourceAudioPresence: () => settled };
});

vi.mock("@/components/ui/toast", () => ({
	toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

let dom: ReturnType<typeof installMinimalDom>;
let root: Root;

beforeEach(() => {
	dom = installMinimalDom();
	editorPlayheadStore.setTime(0);
	probes.canvasRenders = 0;
	probes.toolbar = null;
	probes.canvas = null;
	probes.range = null;
	root = createRoot(dom.container as unknown as HTMLElement);
});

afterEach(() => {
	act(() => root.unmount());
	editorPlayheadStore.setTime(0);
	dom.cleanup();
});

function createProps(): TimelineEditorProps {
	return {
		videoDuration: 10,
		onSeek: vi.fn(),
		cursorTelemetry: [],
		autoSuggestZoomsTrigger: 0,
		onAutoSuggestZoomsConsumed: vi.fn(),
		disableAutoSuggestedZooms: false,
		zoomRegions: [],
		onZoomAdded: vi.fn(),
		onZoomSuggested: vi.fn(),
		onZoomSpanChange: vi.fn(),
		onZoomDelete: vi.fn(),
		selection: null,
		onClearSelection: vi.fn(),
		onSelectZoom: vi.fn(),
		clipRegions: [],
		onClipSplit: vi.fn(),
		onClipSpanChange: vi.fn(),
		onClipDelete: vi.fn(),
		onSelectClip: vi.fn(),
		annotationRegions: [],
		onAnnotationAdded: vi.fn(),
		onAnnotationSpanChange: vi.fn(),
		onAnnotationDelete: vi.fn(),
		onSelectAnnotation: vi.fn(),
		audioRegions: [],
		onAudioAdded: vi.fn(),
		onAudioSpanChange: vi.fn(),
		onAudioDelete: vi.fn(),
		onSelectAudio: vi.fn(),
		captionRegions: [],
		onCaptionSpanChange: vi.fn(),
		onCaptionDelete: vi.fn(),
		onCaptionAdded: vi.fn(),
		captionsEnabled: true,
		captionQuickAddEnabled: true,
		onSelectCaption: vi.fn(),
		videoPath: null,
		videoSourcePath: null,
		cursorTelemetrySourcePath: null,
		showSourceAudioTrack: false,
		sourceAudioResourceVersion: 0,
		onSourceAudioAvailabilityChange: vi.fn(),
		getSourceAudioTrackSettingsForClip: () => ({}),
		onSourceAudioTracksMetaChange: vi.fn(),
	};
}

function mount(props: TimelineEditorProps, ref = createRef<TimelineEditorHandle>()) {
	act(() => {
		root.render(<TimelineEditor ref={ref} {...props} />);
	});
	return ref;
}

describe("TimelineEditor playhead isolation", () => {
	it("does not re-render on playhead commits", () => {
		mount(createProps());
		const rendersAfterMount = probes.canvasRenders;
		expect(rendersAfterMount).toBeGreaterThan(0);

		for (let tick = 1; tick <= 20; tick += 1) {
			act(() => editorPlayheadStore.setTime(tick * 0.05));
		}

		expect(probes.canvasRenders).toBe(rendersAfterMount);
		expect(probes.canvas).not.toHaveProperty("currentTimeMs");
	});

	it("skips re-rendering when the parent re-renders with the same props", () => {
		const props = createProps();
		const ref = mount(props);
		const rendersAfterMount = probes.canvasRenders;

		mount({ ...props }, ref);

		expect(probes.canvasRenders).toBe(rendersAfterMount);
	});
});

it("passes zoom scale, ramp timings and mapped activity to the canvas without rebuilding ticks on a timing edit", () => {
	const props = createProps();
	props.zoomRegions = [
		{ id: "z", depth: 3, scale: 2.75, focus: { cx: 0.5, cy: 0.5 }, startMs: 0, endMs: 1500 },
	];
	props.zoomInDurationMs = 200;
	props.zoomOutDurationMs = 600;
	props.keystrokeTimesMs = [1200];
	props.clipRegions = [{ id: "clip", startMs: 0, endMs: 1500, sourceStartMs: 1000, speed: 2 }];
	const ref = mount(props);
	const ticks = probes.canvas?.zoomActivityTicks;
	expect(probes.canvas).toMatchObject({ zoomInDurationMs: 200, zoomOutDurationMs: 600 });
	expect(ticks).toEqual([{ timeMs: 100, kind: "typing" }]);
	expect(probes.canvas?.items.find((i) => i.id === "z")?.zoomScale).toBe(2.75);
	mount({ ...props, zoomOutDurationMs: 500 }, ref);
	expect(probes.canvas?.zoomActivityTicks).toBe(ticks);
});

describe("TimelineEditor canvas selection", () => {
	it("passes the selected block and routes selects by kind", () => {
		const props: TimelineEditorProps = {
			...createProps(),
			selection: { kind: "zoom", id: "zoom-1" },
		};
		mount(props);
		expect(probes.canvas?.selection).toEqual({ kind: "zoom", id: "zoom-1" });

		act(() => probes.canvas?.selectHandlers?.zoom?.("zoom-2"));
		expect(props.onSelectZoom).toHaveBeenLastCalledWith("zoom-2");

		mount({ ...props, selection: null });
		expect(probes.canvas?.selection).toBeNull();
	});
});

describe("TimelineEditor action-time playhead reads", () => {
	it("splits at the playhead committed after the last render", () => {
		const props = createProps();
		mount(props);
		const renders = probes.canvasRenders;

		act(() => editorPlayheadStore.setTime(2.5));
		probes.toolbar?.onSplit();
		expect(props.onClipSplit).toHaveBeenLastCalledWith(2500);

		// Right after a seek, before anything re-renders.
		editorPlayheadStore.setTime(7.25);
		probes.toolbar?.onSplit();
		expect(props.onClipSplit).toHaveBeenLastCalledWith(7250);
		expect(probes.canvasRenders).toBe(renders);
	});

	it("adds zooms and annotations at the current playhead through the handle", () => {
		const props = createProps();
		const ref = mount(props);

		act(() => editorPlayheadStore.setTime(4));
		act(() => ref.current?.addZoom());
		expect(props.onZoomAdded).toHaveBeenLastCalledWith({ start: 4000, end: 5000 });

		act(() => ref.current?.addAnnotation());
		expect(props.onAnnotationAdded).toHaveBeenLastCalledWith({ start: 4000, end: 5000 }, 0);
	});

	it("adds a caption at the current playhead from the track header", () => {
		const props = createProps();
		mount(props);

		act(() => editorPlayheadStore.setTime(3));
		act(() => probes.canvas?.trackActions?.onAddCaption?.());

		expect(props.onCaptionAdded).toHaveBeenCalledTimes(1);
		expect(vi.mocked(props.onCaptionAdded)?.mock.calls[0][0].start).toBe(3000);
	});

	it("anchors timeline zoom on the current playhead", () => {
		mount(createProps());
		const initialRange = probes.range as Range;
		expect(initialRange).not.toBeNull();

		act(() => editorPlayheadStore.setTime(2));
		act(() => probes.toolbar?.onZoomLevelChange(50));

		const bounds = {
			totalMs: 10_000,
			minVisibleRangeMs: calculateTimelineScale(10).minVisibleRangeMs,
		};
		const anchored = getRangeForTimelineZoomLevel(50, initialRange, {
			...bounds,
			anchorMs: 2000,
		});
		const centered = getRangeForTimelineZoomLevel(50, initialRange, bounds);
		expect(anchored.start).not.toBeCloseTo(centered.start, 0);
		expect(probes.range?.start).toBeCloseTo(anchored.start, 5);
		expect(probes.range?.end).toBeCloseTo(anchored.end, 5);
	});
});
