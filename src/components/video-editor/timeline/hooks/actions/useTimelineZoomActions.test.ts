import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { mapCursorTelemetryToTimeline } from "../../../autoZoom/clipTelemetryMapping";
import { installMinimalDom } from "../../../testing/minimalDom";
import { timelineNotifications } from "../utils/timelineNotifications";
import { useTimelineZoomActions } from "./useTimelineZoomActions";

vi.mock("@/contexts/I18nContext", () => ({ useScopedT: () => String }));
vi.mock("../utils/timelineNotifications", () => ({
	timelineNotifications: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
type Params = Parameters<typeof useTimelineZoomActions>[0];
const focus = { cx: 0.4, cy: 0.5 };
const click = { ...focus, timeMs: 1000, interactionType: "click" as const };
let close: (() => void) | undefined;
afterEach(() => {
	close?.();
	vi.clearAllMocks();
});
function setup(changes: Partial<Params> = {}) {
	const dom = installMinimalDom(),
		root = createRoot(dom.container as unknown as HTMLElement);
	const suggested = vi.fn(),
		replace = vi.fn();
	const params: Params = {
		timeline: { totalMs: 10000, videoDuration: 10, getCurrentTimeMs: () => 0 },
		regions: { zoom: [], clip: [] },
		options: { disableAutoSuggestedZooms: false },
		cursorTelemetry: [click],
		autoSuggestZoomsTrigger: 0,
		onZoomAdded: vi.fn(),
		onZoomSuggested: suggested,
		onReplaceAutoZooms: replace,
		...changes,
	};
	let actions!: ReturnType<typeof useTimelineZoomActions>;
	function Probe({ params }: { params: Params }) {
		actions = useTimelineZoomActions(params);
		return null;
	}
	const render = (p: Params) => act(() => root.render(createElement(Probe, { params: p })));
	render(params);
	close = () => {
		act(() => root.unmount());
		dom.cleanup();
	};
	return { actions, params, render, suggested, replace };
}
it("accepts single-click and keystroke-only runs, and honors the fresh-recording preference", () => {
	const { actions, suggested, params, render } = setup({
		options: { disableAutoSuggestedZooms: true },
	});
	actions.handleSuggestZooms(true);
	expect(suggested).not.toHaveBeenCalled();
	actions.handleSuggestZooms();
	expect(suggested).toHaveBeenCalledWith(
		{ start: 650, end: 2200 },
		focus,
		expect.objectContaining({ source: "auto", scale: 1.8 }),
	);
	render({
		...params,
		cursorTelemetry: [],
		keystrokeEvents: [
			{ type: "down", key: "k", code: "KeyK", modifiers: ["meta"], timeMs: 2800 },
		],
		options: { disableAutoSuggestedZooms: false },
		autoSuggestZoomsTrigger: 1,
	});
	expect(suggested).toHaveBeenLastCalledWith(
		{ start: 2500, end: 4300 },
		{ cx: 0.5, cy: 0.36 },
		expect.anything(),
	);
});
it("reserves only pinned regions for regeneration and avoids mapping cursor samples twice", () => {
	const clips = [{ startMs: 0, endMs: 10000, sourceStartMs: 2000 }];
	const zoom = {
		id: "a",
		startMs: 600,
		endMs: 2300,
		focus,
		depth: 3 as const,
		source: "auto" as const,
	};
	const pinned = { ...zoom, id: "b", source: "manual" as const, startMs: 4500, endMs: 5500 };
	const mapped = mapCursorTelemetryToTimeline(
		[
			{ ...click, timeMs: 3000 },
			{ ...click, timeMs: 7000 },
		],
		clips,
	);
	const { actions, replace, suggested } = setup({
		regions: { zoom: [zoom, pinned], clip: clips },
		cursorTelemetry: mapped,
	});
	actions.handleSuggestZooms();
	expect(suggested).not.toHaveBeenCalled();
	actions.handleRegenerateAutoZooms({ preset: "dynamic" });
	expect(replace).toHaveBeenCalledWith([expect.objectContaining({ start: 650, scale: 2.1 })]);
	expect(timelineNotifications.success).toHaveBeenCalledWith("zoom.regenerated");
});
it("falls back to the existing suggestion handler and prefers dirty rects over the sampler factory", async () => {
	const frameSampler = vi.fn(() => ({ sampleFrame: vi.fn() }));
	const { actions, suggested } = setup({
		frameSampler,
		onReplaceAutoZooms: undefined,
		telemetryExtras: {
			dirtyRects: [
				{
					timeMs: 1100,
					totalCoverage: 0.02,
					rects: [{ x: 0.4, y: 0.4, width: 0.2, height: 0.1 }],
				},
			],
		},
	});
	await actions.handleRegenerateAutoZooms();
	expect(frameSampler).not.toHaveBeenCalled();
	expect(suggested).toHaveBeenCalledTimes(1);
});
it("discards asynchronous results when the edit changes during sampling", async () => {
	let resume!: () => void;
	const gate = new Promise<void>((resolve) => {
		resume = resolve;
	});
	const frameSampler = {
		sampleFrame: vi.fn(async () => {
			await gate;
			return null;
		}),
	};
	const { actions, params, render, replace } = setup({ frameSampler });
	const pending = actions.handleRegenerateAutoZooms();
	expect(frameSampler.sampleFrame).toHaveBeenCalled();
	render({ ...params, cursorTelemetry: [] });
	resume();
	await pending;
	expect(replace).not.toHaveBeenCalled();
});

it("disposes factory-created frame samplers and aborts in-flight decode on edit change", async () => {
	let capturedSignal: AbortSignal | undefined;
	const dispose = vi.fn();
	let resume!: () => void;
	const gate = new Promise<void>((resolve) => {
		resume = resolve;
	});
	const frameSampler = vi.fn((signal?: AbortSignal) => {
		capturedSignal = signal;
		return {
			sampleFrame: vi.fn(async () => {
				await gate;
				return null;
			}),
			dispose,
		};
	});
	const { actions, params, render, replace } = setup({ frameSampler });
	const pending = actions.handleRegenerateAutoZooms();
	expect(capturedSignal?.aborted).toBe(false);
	render({ ...params, cursorTelemetry: [] });
	expect(capturedSignal?.aborted).toBe(true);
	resume();
	await pending;
	expect(dispose).toHaveBeenCalledTimes(1);
	expect(replace).not.toHaveBeenCalled();
});
