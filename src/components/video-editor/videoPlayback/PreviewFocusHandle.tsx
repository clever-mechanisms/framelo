import type React from "react";
import { type RefObject, useCallback, useEffect, useMemo, useRef } from "react";
import { clampFocusToStage } from "@/lib/scene/camera/focusUtils";
import { clamp01 } from "@/lib/scene/camera/mathUtils";
import type { ZoomFocus, ZoomRegion } from "@/lib/scene/model/zoom";
import { updateOverlayIndicator } from "./overlayUtils";
import type { PreviewSceneEngine } from "./PreviewSceneEngine";

// The zoom focus handle on the preview: the selected manual zoom's focus box, dragged on
// the overlay while paused to move the zoom's focus.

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
			style={{ display: "none", pointerEvents: "none" }}
		/>
	);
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
	}: {
		zoomRegions: ZoomRegion[];
		selectedZoomId: string | null;
		onSelectZoom: (id: string | null) => void;
		onZoomFocusChange: (id: string, focus: ZoomFocus) => void;
	},
) {
	const focusIndicatorRef = useRef<HTMLDivElement | null>(null);
	const isDraggingFocusRef = useRef(false);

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

	const updateFocusFromClientPoint = (clientX: number, clientY: number) => {
		const overlayEl = overlayRef.current;
		if (!overlayEl) return;

		const region = engine.selectedZoomRegion();
		if (!region) return;

		const rect = overlayEl.getBoundingClientRect();
		if (!rect.width || !rect.height) {
			return;
		}

		const localX = clientX - rect.left;
		const localY = clientY - rect.top;
		const baseMask = engine.baseMask;

		const unclampedFocus: ZoomFocus = {
			cx: clamp01((localX - baseMask.x) / Math.max(1, baseMask.width)),
			cy: clamp01((localY - baseMask.y) / Math.max(1, baseMask.height)),
		};
		const clampedFocus = clampFocusToStage(unclampedFocus, region.depth, engine.stageSize);

		onZoomFocusChange(region.id, clampedFocus);
		updateOverlayForRegion({ ...region, focus: clampedFocus }, clampedFocus);
	};

	const endFocusDrag = (event: React.PointerEvent<HTMLDivElement>) => {
		if (!isDraggingFocusRef.current) return;
		isDraggingFocusRef.current = false;
		try {
			event.currentTarget.releasePointerCapture(event.pointerId);
		} catch {
			/* Pointer capture may already be released during drag cleanup. */
		}
	};

	const pointerHandlers = {
		onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
			if (engine.isPlaying) return;
			const region = engine.selectedZoomRegion();
			if (region?.mode !== "manual") return;
			onSelectZoom(region.id);
			event.preventDefault();
			isDraggingFocusRef.current = true;
			event.currentTarget.setPointerCapture(event.pointerId);
			updateFocusFromClientPoint(event.clientX, event.clientY);
		},
		onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
			if (!isDraggingFocusRef.current) return;
			event.preventDefault();
			updateFocusFromClientPoint(event.clientX, event.clientY);
		},
		onPointerUp: endFocusDrag,
		onPointerLeave: endFocusDrag,
	};

	return { focusIndicatorRef, selectedZoom, updateOverlayForRegion, pointerHandlers };
}

/** Shows the selected zoom's focus box, and lets the overlay take drags for a manual zoom. */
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
		updateOverlayForRegion(selectedZoom);
	}, [selectedZoom, ready, updateOverlayForRegion]);

	useEffect(() => {
		const overlayEl = overlayRef.current;
		if (!overlayEl) return;
		if (selectedZoom?.mode !== "manual") {
			overlayEl.style.cursor = "default";
			overlayEl.style.pointerEvents = "none";
			return;
		}
		overlayEl.style.cursor = isPlaying ? "not-allowed" : "crosshair";
		overlayEl.style.pointerEvents = isPlaying ? "none" : "auto";
	}, [overlayRef, selectedZoom, isPlaying]);
}
