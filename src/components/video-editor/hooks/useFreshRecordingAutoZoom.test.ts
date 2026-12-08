import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { FreshRecordingAutoZoom } from "../state/freshRecordingAutoZoom";
import { installMinimalDom } from "../testing/minimalDom";
import { useFreshRecordingAutoZoom } from "./useFreshRecordingAutoZoom";

it("schedules for a click, two samples, or keyboard-only input once ready", () => {
	const dom = installMinimalDom(),
		root = createRoot(dom.container as unknown as HTMLElement);
	const freshZoom = new FreshRecordingAutoZoom();
	const schedule = vi.spyOn(freshZoom, "schedule").mockImplementation((_p, _n, run) => run());
	const trigger = vi.fn();
	let consumed: () => void = () => undefined;
	function Probe(props: {
		samples: Parameters<typeof useFreshRecordingAutoZoom>[0]["normalizedCursorTelemetry"];
		keys?: number;
		ready?: boolean;
	}) {
		consumed = useFreshRecordingAutoZoom({
			videoPath: "clip",
			loading: false,
			isPreviewReady: props.ready ?? true,
			duration: 10,
			cursorTelemetryCount: props.samples.length,
			normalizedCursorTelemetry: props.samples,
			keystrokeCount: props.keys,
			zoomRegions: [],
			setAutoSuggestZoomsTrigger: trigger,
			freshZoom,
		}).handleAutoSuggestZoomsConsumed;
		return null;
	}
	const point = { timeMs: 1, cx: 0.4, cy: 0.5 };
	try {
		act(() => root.render(createElement(Probe, { samples: [point] })));
		act(() => root.render(createElement(Probe, { samples: [], keys: 3, ready: false })));
		expect(schedule).not.toHaveBeenCalled();
		act(() =>
			root.render(
				createElement(Probe, { samples: [{ ...point, interactionType: "click" }] }),
			),
		);
		act(() => root.render(createElement(Probe, { samples: [point, point] })));
		act(() => root.render(createElement(Probe, { samples: [], keys: 3 })));
		act(() => root.render(createElement(Probe, { samples: [] })));
		act(() => freshZoom.setKeystrokeCount("other", 7));
		act(() => freshZoom.setKeystrokeCount("clip", 4));
		expect(schedule.mock.calls.map((c) => c[1])).toEqual([1, 2, 3, 4]);
		expect(trigger.mock.calls[0][0](7)).toBe(8);
		consumed();
		expect(trigger).toHaveBeenLastCalledWith(0);
	} finally {
		act(() => root.unmount());
		dom.cleanup();
	}
});
