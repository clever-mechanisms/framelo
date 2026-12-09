import { createRef, type PointerEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import { bindZoomScaleChange } from "./overlayUtils";
import { PreviewFocusIndicator, usePreviewFocusHandle } from "./PreviewFocusHandle";
import type { PreviewSceneEngine } from "./PreviewSceneEngine";

function mount(scaleCallback = true) {
	const region: ZoomRegion = {
		id: "z",
		depth: 3,
		scale: 2,
		focus: { cx: 0.5, cy: 0.5 },
		mode: "auto",
		startMs: 0,
		endMs: 1000,
	};
	const engine = {
		isPlaying: false,
		baseMask: { x: 0, y: 0, width: 400, height: 200 },
		selectedZoomRegion: () => region,
	};
	const overlay = {
		style: {},
		clientWidth: 400,
		clientHeight: 200,
		getBoundingClientRect: () => ({ left: 10, top: 20 }),
		setPointerCapture: vi.fn(),
		hasPointerCapture: () => true,
		releasePointerCapture: vi.fn(),
	};
	const onZoomScaleChange = vi.fn();
	const onZoomFocusChange = vi.fn();
	const endBatch = vi.fn();
	const onBeginZoomEditBatch = vi.fn(() => endBatch);
	let handle!: ReturnType<typeof usePreviewFocusHandle>;
	function Probe() {
		handle = usePreviewFocusHandle(
			engine as unknown as PreviewSceneEngine,
			{ current: overlay as unknown as HTMLDivElement },
			{
				zoomRegions: [region],
				selectedZoomId: "z",
				onSelectZoom: vi.fn(),
				onZoomFocusChange,
				onZoomScaleChange: scaleCallback ? onZoomScaleChange : undefined,
				onBeginZoomEditBatch,
			},
		);
		return null;
	}
	renderToStaticMarkup(<Probe />);
	const indicator = { style: {} } as HTMLDivElement;
	handle.focusIndicatorRef.current = indicator;
	const event = (x: number, y: number, corner?: string) =>
		({
			currentTarget: overlay,
			target: { closest: () => (corner ? { dataset: { zoomResizeHandle: corner } } : null) },
			preventDefault: vi.fn(),
			pointerId: 1,
			clientX: x + 10,
			clientY: y + 20,
		}) as unknown as PointerEvent<HTMLDivElement>;
	return {
		handlers: handle.pointerHandlers,
		event,
		onZoomScaleChange,
		onZoomFocusChange,
		onBeginZoomEditBatch,
		endBatch,
		engine,
		indicator,
		region,
	};
}

it("preserves grab offset and lets a click outside aim directly", () => {
	const { handlers, event, onZoomFocusChange } = mount();
	handlers.onPointerDown(event(140, 90));
	expect(onZoomFocusChange).not.toHaveBeenCalled();
	handlers.onPointerMove(event(180, 100));
	expect(onZoomFocusChange).toHaveBeenLastCalledWith("z", { cx: 0.6, cy: 0.55 });
	handlers.onPointerUp(event(180, 100));
	handlers.onPointerDown(event(0, 0));
	expect(onZoomFocusChange).toHaveBeenLastCalledWith("z", { cx: 0.25, cy: 0.25 });
});
it("resizes around the opposite corner without double focus dispatch, batches undo, and ignores drags during playback", () => {
	const {
		handlers,
		event,
		onZoomScaleChange,
		onZoomFocusChange,
		onBeginZoomEditBatch,
		endBatch,
		engine,
		indicator,
	} = mount();
	handlers.onPointerDown(event(300, 150, "se"));
	expect(onBeginZoomEditBatch).toHaveBeenCalledTimes(1);
	handlers.onPointerMove(event(200, 100));
	expect(onZoomScaleChange).toHaveBeenCalledWith("z", 4, { cx: 0.375, cy: 0.375 });
	expect(onZoomFocusChange).not.toHaveBeenCalled();
	expect(indicator.style.width).toBe("100px");
	handlers.onPointerCancel(event(200, 100));
	expect(endBatch).toHaveBeenCalledTimes(1);
	engine.isPlaying = true;
	handlers.onPointerDown(event(0, 0));
	expect(onZoomFocusChange).not.toHaveBeenCalled();
});
it("routes a resize to the selected editor when playback has no explicit scale callback", () => {
	const { handlers, event, onZoomFocusChange } = mount(false);
	const save = vi.fn();
	const unbind = bindZoomScaleChange(onZoomFocusChange, save);
	handlers.onPointerDown(event(300, 150, "se"));
	handlers.onPointerMove(event(200, 100));
	expect(save).toHaveBeenLastCalledWith("z", 4, { cx: 0.375, cy: 0.375 });
	unbind();
	handlers.onPointerMove(event(220, 110));
	expect(save).toHaveBeenCalledTimes(1);
});
it("renders all four resize grips", () => {
	const html = renderToStaticMarkup(<PreviewFocusIndicator indicatorRef={createRef()} />);
	for (const corner of ["nw", "ne", "sw", "se"])
		expect(html).toContain(`data-zoom-resize-handle="${corner}"`);
});
