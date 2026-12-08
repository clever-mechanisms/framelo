import { type PointerEvent, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import {
	mergeHudInteractiveBounds,
	shouldRestoreHudMousePassthroughAfterDrag,
} from "../hudMousePassthrough";
import { setHudOverlayIgnoreMouse } from "../hudOverlayMouseIgnore";
import type { HudOffset } from "../hudViewportBounds";
import { useHudBarLayout } from "./useHudBarLayout";

type HudDragState =
	| {
			mode: "css";
			pointerId: number;
			startX: number;
			startY: number;
			originX: number;
			originY: number;
			initialLeft: number;
			initialTop: number;
			hudWidth: number;
			hudHeight: number;
	  }
	| {
			mode: "window";
			pointerId: number;
	  };

function getCssDragOffset(
	dragState: Extract<HudDragState, { mode: "css" }>,
	clientX: number,
	clientY: number,
) {
	const viewportWidth = window.innerWidth;
	const viewportHeight = window.innerHeight;
	const clampedLeft = Math.min(
		Math.max(0, dragState.initialLeft + (clientX - dragState.startX)),
		Math.max(0, viewportWidth - dragState.hudWidth),
	);
	const clampedTop = Math.min(
		Math.max(0, dragState.initialTop + (clientY - dragState.startY)),
		Math.max(0, viewportHeight - dragState.hudHeight),
	);

	return {
		x: dragState.originX + (clampedLeft - dragState.initialLeft),
		y: dragState.originY + (clampedTop - dragState.initialTop),
	};
}

/**
 * Starts dragging the bar from `hudRect`: the compact window moves itself (main drags it),
 * a work-area window translates the bar with CSS.
 */
function beginHudDrag(
	event: PointerEvent<HTMLDivElement>,
	hudRect: DOMRect,
	hudWindowFullWorkArea: boolean,
	offset: HudOffset,
): HudDragState {
	if (!hudWindowFullWorkArea) {
		window.electronAPI.hudOverlayDrag("start", event.screenX, event.screenY, {
			barRect: {
				left: hudRect.left,
				top: hudRect.top,
				right: hudRect.right,
				bottom: hudRect.bottom,
			},
			barOffset: { ...offset },
		});
		return { mode: "window", pointerId: event.pointerId };
	}

	return {
		mode: "css",
		pointerId: event.pointerId,
		startX: event.clientX,
		startY: event.clientY,
		originX: offset.x,
		originY: offset.y,
		initialLeft: hudRect.left,
		initialTop: hudRect.top,
		hudWidth: hudRect.width,
		hudHeight: hudRect.height,
	};
}

/** The HUD's interactive area: its content, the bar and the floating webcam preview. */
function getHudInteractiveBounds(elements: (HTMLElement | null)[]) {
	return mergeHudInteractiveBounds(
		elements.map((element) => {
			const bounds = element?.getBoundingClientRect();
			return bounds
				? {
						left: bounds.left,
						top: bounds.top,
						right: bounds.right,
						bottom: bounds.bottom,
					}
				: null;
		}),
	);
}

export function useHudBarDrag({
	hudContentRef,
	hudBarRef,
	recordingWebcamPreviewContainerRef,
}: {
	hudContentRef: RefObject<HTMLDivElement | null>;
	hudBarRef: RefObject<HTMLDivElement | null>;
	recordingWebcamPreviewContainerRef: RefObject<HTMLDivElement | null>;
}) {
	// The idle HUD window is compact, so dragging moves the native window. While it covers
	// the work area (floating webcam preview) the bar is translated with CSS instead.
	const [isHudDragging, setIsHudDragging] = useState(false);
	const isHudDraggingRef = useRef(false);
	const {
		recordingHudOffset,
		setRecordingHudOffset,
		hudWindowFullWorkArea,
		hudWindowFullWorkAreaRef,
		hudBarTransformRef,
		recordingHudOffsetRef,
		applyHudBarTransform,
		commitLocalHudOffset,
	} = useHudBarLayout(hudBarRef, isHudDraggingRef);
	const hudDragStartRef = useRef<HudDragState | null>(null);
	const hudDragMoveRafRef = useRef<number | null>(null);
	const hudDragPendingPointerRef = useRef<{
		clientX: number;
		clientY: number;
		screenX: number;
		screenY: number;
	} | null>(null);

	const handleHudBarPointerDown = useCallback(
		(event: PointerEvent<HTMLDivElement>) => {
			if (event.button !== 0) {
				return;
			}

			event.preventDefault();
			event.currentTarget.setPointerCapture(event.pointerId);
			isHudDraggingRef.current = true;
			setIsHudDragging(true);
			setHudOverlayIgnoreMouse(false);
			if (!hudBarRef.current) {
				return;
			}
			const hudRect = hudBarRef.current.getBoundingClientRect();
			hudDragPendingPointerRef.current = null;
			hudDragStartRef.current = beginHudDrag(
				event,
				hudRect,
				hudWindowFullWorkAreaRef.current,
				recordingHudOffsetRef.current,
			);
		},
		[hudBarRef, hudWindowFullWorkAreaRef, recordingHudOffsetRef],
	);

	const handleHudBarPointerMove = useCallback(
		(event: PointerEvent<HTMLDivElement>) => {
			const dragState = hudDragStartRef.current;
			if (!dragState || dragState.pointerId !== event.pointerId) {
				return;
			}

			hudDragPendingPointerRef.current = {
				clientX: event.clientX,
				clientY: event.clientY,
				screenX: event.screenX,
				screenY: event.screenY,
			};
			if (hudDragMoveRafRef.current !== null) {
				return;
			}

			hudDragMoveRafRef.current = requestAnimationFrame(() => {
				hudDragMoveRafRef.current = null;
				const latestDragState = hudDragStartRef.current;
				const pointer = hudDragPendingPointerRef.current;
				if (!latestDragState || !pointer) {
					return;
				}

				if (latestDragState.mode === "window") {
					window.electronAPI.hudOverlayDrag("move", pointer.screenX, pointer.screenY);
					return;
				}

				const nextOffset = getCssDragOffset(
					latestDragState,
					pointer.clientX,
					pointer.clientY,
				);
				recordingHudOffsetRef.current = nextOffset;
				applyHudBarTransform(nextOffset);
			});
		},
		[applyHudBarTransform, recordingHudOffsetRef],
	);

	const handleHudBarPointerUp = useCallback(
		(event: PointerEvent<HTMLDivElement>) => {
			const dragState = hudDragStartRef.current;
			if (!dragState || dragState.pointerId !== event.pointerId) {
				return;
			}

			if (hudDragMoveRafRef.current !== null) {
				cancelAnimationFrame(hudDragMoveRafRef.current);
				hudDragMoveRafRef.current = null;
			}
			const pendingPointer = hudDragPendingPointerRef.current;
			hudDragPendingPointerRef.current = null;
			hudDragStartRef.current = null;
			const wasDragging = isHudDraggingRef.current;
			isHudDraggingRef.current = false;

			if (dragState.mode === "window") {
				if (pendingPointer) {
					window.electronAPI.hudOverlayDrag(
						"move",
						pendingPointer.screenX,
						pendingPointer.screenY,
					);
				}
				window.electronAPI.hudOverlayDrag("end", event.screenX, event.screenY);
				setRecordingHudOffset({ ...recordingHudOffsetRef.current });
			} else {
				const pointer = pendingPointer ?? {
					clientX: event.clientX,
					clientY: event.clientY,
				};
				commitLocalHudOffset(getCssDragOffset(dragState, pointer.clientX, pointer.clientY));
			}

			setIsHudDragging(false);
			if (event.currentTarget.hasPointerCapture(event.pointerId)) {
				event.currentTarget.releasePointerCapture(event.pointerId);
			}
			const hudBounds = getHudInteractiveBounds([
				hudContentRef.current,
				hudBarRef.current,
				recordingWebcamPreviewContainerRef.current,
			]);
			if (
				wasDragging &&
				shouldRestoreHudMousePassthroughAfterDrag(hudBounds, event.clientX, event.clientY)
			) {
				setHudOverlayIgnoreMouse(true);
			}
		},
		[
			commitLocalHudOffset,
			hudBarRef,
			hudContentRef,
			recordingHudOffsetRef,
			recordingWebcamPreviewContainerRef,
			setRecordingHudOffset,
		],
	);

	useEffect(() => {
		return () => {
			if (hudDragMoveRafRef.current !== null) {
				cancelAnimationFrame(hudDragMoveRafRef.current);
			}
			if (hudDragStartRef.current?.mode === "window") {
				window.electronAPI.hudOverlayDrag("end", 0, 0);
			}
			hudDragMoveRafRef.current = null;
			hudDragPendingPointerRef.current = null;
			hudDragStartRef.current = null;
		};
	}, []);

	return {
		recordingHudOffset,
		isHudDragging,
		hudWindowFullWorkArea,
		hudBarTransformRef,
		isHudDraggingRef,
		handleHudBarPointerDown,
		handleHudBarPointerMove,
		handleHudBarPointerUp,
	};
}
