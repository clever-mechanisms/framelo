import { act, type ContextType, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectCaptionCues } from "../captions/captionTimeline";
import {
	type EditorControllers,
	EditorControllersProvider,
} from "../controllers/editorControllers";
import { type EditorRefs, EditorStoreValues } from "../state/editorStore";
import { FreshRecordingAutoZoom } from "../state/freshRecordingAutoZoom";
import type { AppearanceState } from "../state/useAppearanceState";
import type { EditorPlayback, EditorPreview, EditorSession } from "../state/useEditorSessionState";
import type { ProjectState } from "../state/useProjectState";
import type { TimelineState } from "../state/useTimelineState";
import { installMinimalDom } from "../testing/minimalDom";
import { TimelineSmartZoomContext } from "../timeline/hooks/actions/useTimelineZoomActions";
import type { TimelineEditorProps } from "../timeline/TimelineEditor";
import { editorPlayheadStore } from "../videoPlayback/playheadStore";
import { EditorTimelinePanel } from "./EditorTimelinePanel";

const probe = vi.hoisted(() => ({
	renders: 0,
	smart: null as ContextType<typeof TimelineSmartZoomContext> | null,
	props: null as TimelineEditorProps | null,
}));

// A memoized stand-in for the timeline: it re-renders only when the panel passes it
// changed props, which is what the real (memoized) TimelineEditor does.
vi.mock("../timeline/TimelineEditor", async () => {
	const { memo, useContext } = await vi.importActual<typeof import("react")>("react");
	return {
		default: memo((props: TimelineEditorProps) => {
			probe.smart = useContext(TimelineSmartZoomContext);
			probe.renders += 1;
			probe.props = props;
			return null;
		}),
	};
});

vi.mock("./EditorSidebar", () => ({ INSPECTOR_RAIL_COMPACT_HEIGHT_PX: 276 }));

const clips = [
	{ id: "a", startMs: 0, endMs: 1000, sourceStartMs: 0, speed: 3 },
	{ id: "b", startMs: 2000, endMs: 3000, sourceStartMs: 6000, speed: 3 },
];
// The "crossing" cue is split into [500, 1000) and [2000, 2500) on the timeline.
const captionFragments = projectCaptionCues(
	[{ id: "crossing", startMs: 1500, endMs: 7500, text: "kept" }],
	clips,
);

/** The panel over stand-in store and controller values, with one caption cue selected or none. */
function renderPanel(selectedCaptionId: string | null, videoSourcePath: string | null = null) {
	const stable = () => undefined;
	const timeline = {
		edit: {
			clipRegions: clips,
			zoomRegions: [],
			trimRegions: [],
			audioRegions: [],
			annotationRegions: [],
			autoCaptionSettings: { enabled: true, timelineQuickAdd: true },
		},
		selection: selectedCaptionId ? { kind: "caption", id: selectedCaptionId } : null,
		clearSelection: stable,
		cursorTelemetrySourcePath: null,
		sourceAudioFallbackRefreshKey: 0,
		setHasClipSourceAudio: stable,
	} as unknown as TimelineState;
	const project = { videoPath: null, videoSourcePath } as unknown as ProjectState;
	const appearance = { autoApplyFreshRecordingAutoZooms: true } as unknown as AppearanceState;
	const session = { autoSuggestZoomsTrigger: 0 } as unknown as EditorSession;
	const refs = {
		timelineRef: createRef(),
		videoPlaybackRef: createRef(),
		freshZoom: new FreshRecordingAutoZoom(),
	} as unknown as EditorRefs;
	const controllers = {
		editing: {
			keystrokes: [],
			cursor: {
				normalizedCursorTelemetry: [1500, 4000, 7500].map((timeMs) => ({
					timeMs,
					cx: 0.5,
					cy: 0.6,
				})),
			},
			projection: { timelineDuration: 3, effectiveCaptionRegions: captionFragments },
			playback: { handleTimelineSeek: stable },
			audio: {
				sourceAudioTrackMeta: [],
				getSourceAudioTrackSettingsForClip: () => ({}),
				onSourceAudioTracksMetaChange: stable,
			},
			zoomCommands: {},
			clipCommands: {},
			audioCommands: {},
			captionCommands: {
				handleCaptionRetime: stable,
				handleSelectCaption: stable,
				handleCaptionDelete: stable,
				handleCaptionAdded: stable,
			},
			annotationCommands: {},
			handleSelectAnnotation: stable,
			handleAutoSuggestZoomsConsumed: stable,
		},
	} as unknown as EditorControllers;
	act(() =>
		root.render(
			<EditorStoreValues
				project={project}
				timeline={timeline}
				appearance={appearance}
				session={session}
				playback={{} as EditorPlayback}
				preview={{} as EditorPreview}
				refs={refs}
			>
				<EditorControllersProvider {...controllers}>
					<EditorTimelinePanel />
				</EditorControllersProvider>
			</EditorStoreValues>,
		),
	);
}

let dom: ReturnType<typeof installMinimalDom>;
let root: Root;

beforeEach(() => {
	dom = installMinimalDom();
	editorPlayheadStore.setTime(0);
	probe.renders = 0;
	probe.props = null;
	root = createRoot(dom.container as unknown as HTMLElement);
});

afterEach(() => {
	act(() => root.unmount());
	editorPlayheadStore.setTime(0);
	dom.cleanup();
});

function tickPlayhead(fromSeconds: number, toSeconds: number) {
	for (let time = fromSeconds; time <= toSeconds; time += 0.05) {
		act(() => editorPlayheadStore.setTime(time));
	}
}

describe("EditorTimelinePanel playhead subscription", () => {
	it("does not re-render the timeline on playhead commits", () => {
		renderPanel(null);
		expect(probe.renders).toBe(1);

		tickPlayhead(0, 3);

		expect(probe.renders).toBe(1);
		expect(probe.props).not.toHaveProperty("currentTime");
		expect(probe.props).not.toHaveProperty("playheadTime");
		expect(probe.props?.selection).toBeNull();
		expect(probe.props?.cursorTelemetry.map((p) => p.timeMs)).toEqual([500, 2500]);
	});

	it("moves the caption highlight with the playhead, re-rendering only when it changes", () => {
		const [first, second] = captionFragments;
		act(() => editorPlayheadStore.setTime(0.6));
		renderPanel("crossing");
		expect(probe.props?.selection).toEqual({ kind: "caption", id: first.id });
		const renders = probe.renders;

		// Inside the first fragment, then in the gap (falls back to the first fragment).
		tickPlayhead(0.65, 1.95);
		expect(probe.renders).toBe(renders);

		act(() => editorPlayheadStore.setTime(2.1));
		expect(probe.props?.selection).toEqual({ kind: "caption", id: second.id });
		expect(probe.renders).toBe(renders + 1);

		tickPlayhead(2.15, 2.45);
		expect(probe.renders).toBe(renders + 1);

		act(() => editorPlayheadStore.setTime(2.6));
		expect(probe.props?.selection).toEqual({ kind: "caption", id: first.id });
	});

	it("keeps the caption callbacks stable across highlight changes", () => {
		act(() => editorPlayheadStore.setTime(0.6));
		renderPanel("crossing");
		const before = probe.props;

		act(() => editorPlayheadStore.setTime(2.1));

		expect(probe.props).not.toBe(before);
		expect(probe.props?.onSelectCaption).toBe(before?.onSelectCaption);
		expect(probe.props?.onCaptionSpanChange).toBe(before?.onCaptionSpanChange);
		expect(probe.props?.onCaptionDelete).toBe(before?.onCaptionDelete);
	});
});

it("reads native outcome collections on demand and shares the read for a source", async () => {
	const dirtyRects = [{ timeMs: 1500, rects: [], totalCoverage: 0.6 }];
	const getCursorTelemetry = vi.fn(async () => ({
		success: true,
		samples: [],
		dirtyRects,
		appSwitches: [],
		scrollEvents: [],
	}));
	Object.assign(window, { electronAPI: { getCursorTelemetry } });
	renderPanel(null, "rec.mov");
	expect(getCursorTelemetry).not.toHaveBeenCalled();
	const inputs = probe.smart;
	const values = await Promise.all([
		inputs?.loadTelemetryExtras?.(),
		inputs?.loadTelemetryExtras?.(),
	]);
	expect(getCursorTelemetry).toHaveBeenCalledExactlyOnceWith("rec.mov");
	expect(values[0]).toBe(values[1]);
	expect(values[0]).toEqual({ dirtyRects, appSwitches: [], scrollEvents: [] });
});
