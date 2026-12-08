import { type PointerEvent, type RefObject, useCallback, useRef } from "react";
import {
	resizeWebcamPreview,
	saveWebcamPreviewPreference,
	WEBCAM_PREVIEW_SIZE_STORAGE_KEY,
	type WebcamPreviewAppearance,
	type WebcamPreviewResizeHandle,
	type WebcamPreviewSize,
} from "../floatingWebcamPreview";
import { shouldRestoreHudMousePassthroughAfterDrag } from "../hudMousePassthrough";
import { setHudOverlayIgnoreMouse } from "../hudOverlayMouseIgnore";

type PreviewOffset = { x: number; y: number };

/**
 * Resizing the floating webcam preview from its corner handles: the container follows the
 * pointer directly, and the size (saved) and offset are committed on release.
 */
export function useWebcamPreviewResize({
	containerRef,
	webcamPreviewOffsetRef,
	setWebcamPreviewOffset,
	isWebcamPreviewDraggingRef,
	webcamPreviewSize,
	shape,
	setWebcamPreviewSize,
}: {
	containerRef: RefObject<HTMLDivElement | null>;
	webcamPreviewOffsetRef: RefObject<PreviewOffset>;
	setWebcamPreviewOffset: (offset: PreviewOffset) => void;
	isWebcamPreviewDraggingRef: RefObject<boolean>;
	webcamPreviewSize: WebcamPreviewSize;
	shape: WebcamPreviewAppearance["shape"];
	setWebcamPreviewSize: (size: WebcamPreviewSize) => void;
}) {
	const webcamPreviewResizeRef = useRef<{
		pointerId: number;
		handle: WebcamPreviewResizeHandle;
		startX: number;
		startY: number;
		startRect: DOMRect;
		startOffset: { x: number; y: number };
		size: { width: number; height: number };
		keepSquare: boolean;
	} | null>(null);

	const handleWebcamPreviewResizePointerDown = useCallback(
		(event: PointerEvent<HTMLDivElement>) => {
			const container = containerRef.current;
			if (event.button !== 0 || !container) {
				return;
			}

			// Keep the container's drag handler from treating this as a move.
			event.preventDefault();
			event.stopPropagation();
			setHudOverlayIgnoreMouse(false);
			isWebcamPreviewDraggingRef.current = true;
			webcamPreviewResizeRef.current = {
				pointerId: event.pointerId,
				handle: event.currentTarget.dataset.resizeHandle as WebcamPreviewResizeHandle,
				startX: event.clientX,
				startY: event.clientY,
				startRect: container.getBoundingClientRect(),
				startOffset: webcamPreviewOffsetRef.current,
				size: webcamPreviewSize,
				keepSquare: shape === "circle",
			};
			event.currentTarget.setPointerCapture(event.pointerId);
		},
		[
			containerRef,
			isWebcamPreviewDraggingRef,
			shape,
			webcamPreviewOffsetRef,
			webcamPreviewSize,
		],
	);

	const handleWebcamPreviewResizePointerMove = useCallback(
		(event: PointerEvent<HTMLDivElement>) => {
			const resizeState = webcamPreviewResizeRef.current;
			const container = containerRef.current;
			if (!resizeState || resizeState.pointerId !== event.pointerId || !container) {
				return;
			}

			const { width, height, shiftX, shiftY } = resizeWebcamPreview(
				resizeState.handle,
				resizeState.startRect,
				event.clientX - resizeState.startX,
				event.clientY - resizeState.startY,
				{ width: window.innerWidth, height: window.innerHeight },
				resizeState.keepSquare,
			);
			resizeState.size = { width, height };
			webcamPreviewOffsetRef.current = {
				x: resizeState.startOffset.x + shiftX,
				y: resizeState.startOffset.y + shiftY,
			};
			container.style.width = `${width}px`;
			container.style.height = `${height}px`;
			container.style.transform = `translate(${webcamPreviewOffsetRef.current.x}px, ${webcamPreviewOffsetRef.current.y}px)`;
		},
		[containerRef, webcamPreviewOffsetRef],
	);

	const handleWebcamPreviewResizePointerUp = useCallback(
		(event: PointerEvent<HTMLDivElement>) => {
			const resizeState = webcamPreviewResizeRef.current;
			if (!resizeState || resizeState.pointerId !== event.pointerId) {
				return;
			}

			webcamPreviewResizeRef.current = null;
			isWebcamPreviewDraggingRef.current = false;
			setWebcamPreviewSize(resizeState.size);
			setWebcamPreviewOffset({ ...webcamPreviewOffsetRef.current });
			saveWebcamPreviewPreference(WEBCAM_PREVIEW_SIZE_STORAGE_KEY, resizeState.size);
			if (event.currentTarget.hasPointerCapture(event.pointerId)) {
				event.currentTarget.releasePointerCapture(event.pointerId);
			}
			const previewBounds = containerRef.current?.getBoundingClientRect();
			if (
				shouldRestoreHudMousePassthroughAfterDrag(
					previewBounds ?? null,
					event.clientX,
					event.clientY,
				)
			) {
				setHudOverlayIgnoreMouse(true);
			}
		},
		[
			containerRef,
			isWebcamPreviewDraggingRef,
			setWebcamPreviewOffset,
			setWebcamPreviewSize,
			webcamPreviewOffsetRef,
		],
	);

	return {
		handleWebcamPreviewResizePointerDown,
		handleWebcamPreviewResizePointerMove,
		handleWebcamPreviewResizePointerUp,
	};
}
