import type React from "react";
import { type RefObject, useCallback, useEffect, useMemo, useRef } from "react";
import { clampFocusToScale } from "@/lib/scene/camera/focusUtils";
import { resolveZoomScale, type ZoomFocus, type ZoomRegion } from "@/lib/scene/model/zoom";
import {
	computeFramingBoxRect,
	computeResizedZoomFrame,
	type FrameCorner,
	frameGrabOffset,
	previewScaleHandler,
	updateOverlayIndicator,
} from "./overlayUtils";
import type { PreviewSceneEngine } from "./PreviewSceneEngine";

const corners = {
	nw: "-top-1 -left-1 cursor-nwse-resize",
	ne: "-top-1 -right-1 cursor-nesw-resize",
	sw: "-bottom-1 -left-1 cursor-nesw-resize",
	se: "-bottom-1 -right-1 cursor-nwse-resize",
};

const pointAt = (event: React.PointerEvent<HTMLDivElement>) => {
	const rect = event.currentTarget.getBoundingClientRect();
	return { x: event.clientX - rect.left, y: event.clientY - rect.top };
};

/** The focus box of the selected zoom region. */
export function PreviewFocusIndicator({
	indicatorRef,
}: {
	indicatorRef: RefObject<HTMLDivElement | null>;
}) {
	return (
		<div
			ref={indicatorRef}
			className="absolute rounded-md border border-accent/80 bg-accent/20 ring-1 ring-accent/35"
			style={{ display: "none", cursor: "move" }}
		>
			{Object.entries(corners).map(([corner, style]) => (
				<span
					key={corner}
					data-zoom-resize-handle={corner}
					className={`absolute size-2.5 rounded-sm border border-white bg-accent ${style}`}
				/>
			))}
		</div>
	);
}

export interface PreviewZoomFocusHandlers {
	selectedZoomId: string | null;
	onSelectZoom: (id: string | null) => void;
	onZoomFocusChange: (id: string, focus: ZoomFocus) => void;
	onZoomScaleChange?: (id: string, scale: number, focus?: ZoomFocus) => void;
	onBeginZoomEditBatch?: () => () => void;
}

/** The focus box and the overlay's pointer handlers that drag it. */
export function usePreviewFocusHandle(
	engine: PreviewSceneEngine,
	overlayRef: RefObject<HTMLDivElement | null>,
	{
		zoomRegions,
		selectedZoomId,
		onSelectZoom,
		onZoomFocusChange,
		onZoomScaleChange,
		onBeginZoomEditBatch,
	}: PreviewZoomFocusHandlers & { zoomRegions: ZoomRegion[] },
) {
	const focusIndicatorRef = useRef<HTMLDivElement | null>(null);

	const drag = useRef<{
		id: number;
		region: ZoomRegion;
		box: ReturnType<typeof computeFramingBoxRect>;
		corner?: FrameCorner;
		offsetX: number;
		offsetY: number;
		endBatch?: () => void;
	} | null>(null);

	useEffect(
		() => () => {
			drag.current?.endBatch?.();
			drag.current = null;
		},
		[],
	);

	const updateOverlayForRegion = useCallback(
		(region: ZoomRegion | null, focusOverride?: ZoomFocus) => {
			const overlayEl = overlayRef.current;
			const indicatorEl = focusIndicatorRef.current;

			if (!overlayEl || !indicatorEl) {
				return;
			}

			updateOverlayIndicator({
				overlayEl,
				indicatorEl,
				region,
				focusOverride,
				baseMask: engine.baseMask,
				isPlaying: engine.isPlaying,
			});
		},
		[engine, overlayRef],
	);

	const selectedZoom = useMemo(() => {
		if (!selectedZoomId) return null;
		return zoomRegions.find((region) => region.id === selectedZoomId) ?? null;
	}, [zoomRegions, selectedZoomId]);

	const updateDrag = (event: React.PointerEvent<HTMLDivElement>) => {
		const active = drag.current;
		if (
			!active ||
			active.id !== event.pointerId ||
			engine.isPlaying ||
			active.region.id !== selectedZoomId
		)
			return;
		event.preventDefault();
		const { region, corner, box, offsetX, offsetY } = active;
		const mask = engine.baseMask;
		if (!(mask.width > 0 && mask.height > 0)) return;
		const point = pointAt(event);
		const x = point.x - offsetX;
		const y = point.y - offsetY;
		const scale = resolveZoomScale(region);
		const frame = corner
			? computeResizedZoomFrame(mask, box, corner, x, y)
			: {
					scale,
					focus: clampFocusToScale(
						{ cx: (x - mask.x) / mask.width, cy: (y - mask.y) / mask.height },
						scale,
					),
				};
		if (corner) {
			const scaleHandler = previewScaleHandler(onZoomFocusChange, onZoomScaleChange);
			if (scaleHandler) scaleHandler(region.id, frame.scale, frame.focus);
			else onZoomFocusChange(region.id, frame.focus);
		} else {
			onZoomFocusChange(region.id, frame.focus);
		}
		updateOverlayForRegion({ ...region, ...frame });
	};

	const endFocusDrag = (event: React.PointerEvent<HTMLDivElement>) => {
		const active = drag.current;
		if (active?.id !== event.pointerId) return;
		active.endBatch?.();
		drag.current = null;
		if (event.currentTarget.hasPointerCapture(event.pointerId))
			event.currentTarget.releasePointerCapture(event.pointerId);
	};
	const pointerHandlers = {
		onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
			const region = engine.selectedZoomRegion();
			const mask = engine.baseMask;
			if (!region || engine.isPlaying || drag.current || mask.width <= 0 || mask.height <= 0)
				return;
			const box = computeFramingBoxRect(mask, region.focus, resolveZoomScale(region));
			const { x, y } = pointAt(event);
			const handle = (event.target as HTMLElement | null)?.closest<HTMLElement>(
				"[data-zoom-resize-handle]",
			);
			const corner = handle?.dataset.zoomResizeHandle as FrameCorner | undefined;
			const grab = frameGrabOffset(box, x, y, corner);
			const endBatch = onBeginZoomEditBatch?.();
			drag.current = { id: event.pointerId, region, box, corner, ...grab, endBatch };
			onSelectZoom(region.id);
			event.preventDefault();
			event.currentTarget.setPointerCapture(event.pointerId);
			if (grab.centerAtPointer) updateDrag(event);
		},
		onPointerMove: updateDrag,
		onPointerUp: endFocusDrag,
		onPointerCancel: endFocusDrag,
		onLostPointerCapture: endFocusDrag,
	};

	return { focusIndicatorRef, selectedZoom, updateOverlayForRegion, pointerHandlers };
}

/** Shows the selected zoom's focus box, and lets the overlay take drags while paused. */
export function usePreviewFocusOverlaySync(
	overlayRef: RefObject<HTMLDivElement | null>,
	{
		ready,
		selectedZoom,
		isPlaying,
		updateOverlayForRegion,
	}: {
		/** The renderer and the source video are ready (the overlay is mounted). */
		ready: boolean;
		selectedZoom: ZoomRegion | null;
		isPlaying: boolean;
		updateOverlayForRegion: (region: ZoomRegion | null) => void;
	},
) {
	useEffect(() => {
		if (!ready) return;
		updateOverlayForRegion(isPlaying ? null : selectedZoom);
	}, [selectedZoom, ready, updateOverlayForRegion, isPlaying]);

	useEffect(() => {
		const overlayEl = overlayRef.current;
		if (!overlayEl) return;
		if (!selectedZoom) {
			overlayEl.style.cursor = "default";
			overlayEl.style.pointerEvents = "none";
			return;
		}
		overlayEl.style.cursor = isPlaying ? "not-allowed" : "crosshair";
	}, [overlayRef, selectedZoom, isPlaying]);
}
