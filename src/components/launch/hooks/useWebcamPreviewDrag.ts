import { type PointerEvent, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { loadFloatingCameraPreviewPreference } from "@/lib/recordingPreferences";
import { setHudOverlayIgnoreMouse } from "../hudOverlayMouseIgnore";

const WEBCAM_PREVIEW_DRAG_THRESHOLD = 6;
const DEFAULT_WEBCAM_PREVIEW_OFFSET = { x: 0, y: 0 };

type WebcamPreviewDragState = {
	pointerId: number;
	startX: number;
	startY: number;
	originX: number;
	originY: number;
	initialLeft: number;
	initialTop: number;
	previewWidth: number;
	previewHeight: number;
	dragging: boolean;
};

/** Where a drag to `pointer` puts the preview, kept inside the HUD viewport. */
function getWebcamPreviewDragOffset(
	dragState: WebcamPreviewDragState,
	pointer: { clientX: number; clientY: number },
) {
	const latestDeltaX = pointer.clientX - dragState.startX;
	const latestDeltaY = pointer.clientY - dragState.startY;
	// Pointer coordinates and getBoundingClientRect() are relative to the HUD
	// viewport. `screen.width` can use a different display/DPI coordinate space.
	const viewportWidth = window.innerWidth;
	const viewportHeight = window.innerHeight;
	const unclampedLeft = dragState.initialLeft + latestDeltaX;
	const unclampedTop = dragState.initialTop + latestDeltaY;
	const clampedLeft = Math.min(
		Math.max(0, unclampedLeft),
		Math.max(0, viewportWidth - dragState.previewWidth),
	);
	const clampedTop = Math.min(
		Math.max(0, unclampedTop),
		Math.max(0, viewportHeight - dragState.previewHeight),
	);

	return {
		x: dragState.originX + (clampedLeft - dragState.initialLeft),
		y: dragState.originY + (clampedTop - dragState.initialTop),
	};
}

/**
 * Moving the floating webcam preview: the container follows the pointer directly and the
 * offset is committed on release. Turning the webcam off puts the preview back.
 */
export function useWebcamPreviewDrag({
	webcamEnabled,
	containerRef,
	setShowFloatingWebcamPreview,
}: {
	webcamEnabled: boolean;
	containerRef: RefObject<HTMLDivElement | null>;
	setShowFloatingWebcamPreview: (show: boolean) => void;
}) {
	const [webcamPreviewOffset, setWebcamPreviewOffset] = useState(DEFAULT_WEBCAM_PREVIEW_OFFSET);
	const webcamPreviewOffsetRef = useRef(DEFAULT_WEBCAM_PREVIEW_OFFSET);
	const previewDragMoveRafRef = useRef<number | null>(null);
	const previewDragPendingPointerRef = useRef<{ clientX: number; clientY: number } | null>(null);
	const webcamPreviewDragStartRef = useRef<WebcamPreviewDragState | null>(null);
	const isWebcamPreviewDraggingRef = useRef(false);

	useEffect(() => {
		if (!webcamEnabled) {
			webcamPreviewOffsetRef.current = DEFAULT_WEBCAM_PREVIEW_OFFSET;
			setWebcamPreviewOffset(DEFAULT_WEBCAM_PREVIEW_OFFSET);
			if (containerRef.current) {
				containerRef.current.style.transform = "translate(0px, 0px)";
			}
			webcamPreviewDragStartRef.current = null;
			isWebcamPreviewDraggingRef.current = false;
			setShowFloatingWebcamPreview(loadFloatingCameraPreviewPreference());
		}
	}, [containerRef, setShowFloatingWebcamPreview, webcamEnabled]);

	const handleWebcamPreviewPointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0) {
			return;
		}

		const previewRect = event.currentTarget.getBoundingClientRect();

		event.preventDefault();
		setHudOverlayIgnoreMouse(false);
		webcamPreviewDragStartRef.current = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			originX: webcamPreviewOffsetRef.current.x,
			originY: webcamPreviewOffsetRef.current.y,
			initialLeft: previewRect.left,
			initialTop: previewRect.top,
			previewWidth: previewRect.width,
			previewHeight: previewRect.height,
			dragging: false,
		};
		event.currentTarget.setPointerCapture(event.pointerId);
	}, []);

	const handleWebcamPreviewPointerMove = useCallback(
		(event: PointerEvent<HTMLDivElement>) => {
			const dragState = webcamPreviewDragStartRef.current;
			if (!dragState || dragState.pointerId !== event.pointerId) {
				return;
			}

			const deltaX = event.clientX - dragState.startX;
			const deltaY = event.clientY - dragState.startY;

			if (!dragState.dragging && Math.hypot(deltaX, deltaY) < WEBCAM_PREVIEW_DRAG_THRESHOLD) {
				return;
			}

			if (!dragState.dragging) {
				dragState.dragging = true;
				isWebcamPreviewDraggingRef.current = true;
			}

			previewDragPendingPointerRef.current = {
				clientX: event.clientX,
				clientY: event.clientY,
			};
			if (previewDragMoveRafRef.current !== null) {
				return;
			}

			previewDragMoveRafRef.current = requestAnimationFrame(() => {
				previewDragMoveRafRef.current = null;
				const latestDragState = webcamPreviewDragStartRef.current;
				const pointer = previewDragPendingPointerRef.current;
				if (!latestDragState || !pointer) {
					return;
				}

				const nextOffset = getWebcamPreviewDragOffset(latestDragState, pointer);
				webcamPreviewOffsetRef.current = nextOffset;
				if (containerRef.current) {
					containerRef.current.style.transform = `translate(${nextOffset.x}px, ${nextOffset.y}px)`;
				}
			});
		},
		[containerRef],
	);

	const handleWebcamPreviewPointerUp = useCallback((event: PointerEvent<HTMLDivElement>) => {
		const dragState = webcamPreviewDragStartRef.current;
		if (!dragState || dragState.pointerId !== event.pointerId) {
			return;
		}
		if (previewDragMoveRafRef.current !== null) {
			cancelAnimationFrame(previewDragMoveRafRef.current);
			previewDragMoveRafRef.current = null;
		}
		previewDragPendingPointerRef.current = null;

		const wasDragging = dragState.dragging;
		webcamPreviewDragStartRef.current = null;
		isWebcamPreviewDraggingRef.current = false;
		setWebcamPreviewOffset({ ...webcamPreviewOffsetRef.current });
		if (event.currentTarget.hasPointerCapture(event.pointerId)) {
			event.currentTarget.releasePointerCapture(event.pointerId);
		}
		if (wasDragging) {
			setHudOverlayIgnoreMouse(true);
		}
	}, []);

	useEffect(() => {
		return () => {
			if (previewDragMoveRafRef.current !== null) {
				cancelAnimationFrame(previewDragMoveRafRef.current);
			}
			previewDragMoveRafRef.current = null;
			previewDragPendingPointerRef.current = null;
		};
	}, []);

	return {
		webcamPreviewOffset,
		setWebcamPreviewOffset,
		webcamPreviewOffsetRef,
		isWebcamPreviewDraggingRef,
		webcamPreviewDragStartRef,
		handleWebcamPreviewPointerDown,
		handleWebcamPreviewPointerMove,
		handleWebcamPreviewPointerUp,
	};
}
