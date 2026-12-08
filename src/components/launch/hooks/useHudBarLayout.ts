import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { HudOverlayBarLayoutState } from "../../../../shared/ipc/types";
import { clampHudOffsetToViewport, type HudOffset } from "../hudViewportBounds";

const DEFAULT_RECORDING_HUD_OFFSET = { x: 0, y: 0 };

/**
 * Where the recorder bar sits in the HUD window: the offset main pushes (or the renderer
 * chose), applied to the bar's wrapper, and kept inside the viewport as the bar resizes.
 */
export function useHudBarLayout(
	hudBarRef: RefObject<HTMLDivElement | null>,
	isHudDraggingRef: RefObject<boolean>,
) {
	const [recordingHudOffset, setRecordingHudOffset] = useState(DEFAULT_RECORDING_HUD_OFFSET);
	const [hudWindowFullWorkArea, setHudWindowFullWorkArea] = useState(false);
	const hudWindowFullWorkAreaRef = useRef(false);
	const hudBarLayoutEpochRef = useRef(0);
	const hudBarTransformRef = useRef<HTMLDivElement | null>(null);
	const recordingHudOffsetRef = useRef(DEFAULT_RECORDING_HUD_OFFSET);

	const applyHudBarTransform = useCallback((offset: HudOffset) => {
		if (hudBarTransformRef.current) {
			hudBarTransformRef.current.style.transform = `translate3d(${offset.x}px, ${offset.y}px, 0)`;
		}
	}, []);

	/** Commits an offset the renderer chose and tells main where the bar now is. */
	const commitLocalHudOffset = useCallback((offset: HudOffset) => {
		recordingHudOffsetRef.current = offset;
		setRecordingHudOffset(offset);
		window.electronAPI.hudOverlayReportBarOffset(
			offset.x,
			offset.y,
			hudBarLayoutEpochRef.current,
		);
	}, []);

	useEffect(() => {
		recordingHudOffsetRef.current = recordingHudOffset;
		if (!isHudDraggingRef.current) {
			applyHudBarTransform(recordingHudOffset);
		}
	}, [applyHudBarTransform, isHudDraggingRef, recordingHudOffset]);

	// Main owns the compact window position and pushes the bar offset that keeps
	// the bar where the user left it (window clamped at a display edge, or the
	// window switching to/from the work-area-sized webcam layout).
	useEffect(() => {
		let active = true;
		const applyLayout = (layout: HudOverlayBarLayoutState) => {
			if (!active || layout.epoch < hudBarLayoutEpochRef.current) {
				return;
			}
			hudBarLayoutEpochRef.current = layout.epoch;
			hudWindowFullWorkAreaRef.current = layout.fullWorkArea;
			setHudWindowFullWorkArea(layout.fullWorkArea);
			const offset = { x: layout.x, y: layout.y };
			recordingHudOffsetRef.current = offset;
			applyHudBarTransform(offset);
			if (!isHudDraggingRef.current) {
				setRecordingHudOffset(offset);
			}
		};

		const unsubscribe = window.electronAPI.onHudOverlayBarLayoutChanged(applyLayout);
		void window.electronAPI
			?.getHudOverlayBarLayout?.()
			.then(applyLayout)
			.catch(() => {
				// Keep the default layout if main cannot be queried.
			});

		return () => {
			active = false;
			unsubscribe?.();
		};
	}, [applyHudBarTransform, isHudDraggingRef]);

	const keepHudBarInsideViewport = useCallback(() => {
		if (isHudDraggingRef.current || !hudBarRef.current) {
			return;
		}

		// The translated wrapper has the bar's layout size; the bar's own rect also
		// carries its layout-animation transform, which can briefly overshoot.
		const bounds = (hudBarTransformRef.current ?? hudBarRef.current).getBoundingClientRect();
		const nextOffset = clampHudOffsetToViewport(recordingHudOffsetRef.current, bounds, {
			width: window.innerWidth,
			height: window.innerHeight,
		});
		if (
			nextOffset.x === recordingHudOffsetRef.current.x &&
			nextOffset.y === recordingHudOffsetRef.current.y
		) {
			return;
		}

		applyHudBarTransform(nextOffset);
		commitLocalHudOffset(nextOffset);
	}, [applyHudBarTransform, commitLocalHudOffset, hudBarRef, isHudDraggingRef]);

	useEffect(() => {
		const resizeObserver =
			typeof ResizeObserver === "undefined"
				? null
				: new ResizeObserver(keepHudBarInsideViewport);
		if (hudBarRef.current) {
			resizeObserver?.observe(hudBarRef.current);
		}
		window.addEventListener("resize", keepHudBarInsideViewport);

		return () => {
			window.removeEventListener("resize", keepHudBarInsideViewport);
			resizeObserver?.disconnect();
		};
	}, [hudBarRef, keepHudBarInsideViewport]);

	return {
		recordingHudOffset,
		setRecordingHudOffset,
		hudWindowFullWorkArea,
		hudWindowFullWorkAreaRef,
		hudBarTransformRef,
		recordingHudOffsetRef,
		applyHudBarTransform,
		commitLocalHudOffset,
	};
}
