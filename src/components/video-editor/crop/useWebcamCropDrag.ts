import { useEffect, useRef, useState } from "react";
import type { CropRegion } from "@/lib/scene/model/framing";
import { normalizeWebcamCropRegion } from "@/lib/scene/webcam/webcamOverlay";
import { clamp } from "@/lib/valueNormalization";
import type { PreviewFrame } from "./useWebcamCropPreview";
import {
	type CropHandle,
	flipCropHorizontally,
	getKeyboardCropDelta,
	resizeCrop,
} from "./webcamCropGeometry";

interface DragState {
	handle: CropHandle;
	startX: number;
	startY: number;
	initialCrop: CropRegion;
}

interface WebcamCropDragOptions {
	/** The crop as drawn (flipped when the preview is mirrored). */
	visualCrop: CropRegion;
	mirrored: boolean;
	previewFrame: PreviewFrame | null;
	onCropChange: (cropRegion: CropRegion, previewFrame?: PreviewFrame | null) => void;
}

/**
 * Pointer and keyboard editing of the drawn crop. Drags show a draft crop at once and commit it
 * at most once per animation frame (and on release); arrow keys commit straight away.
 */
export function useWebcamCropDrag({
	visualCrop,
	mirrored,
	previewFrame,
	onCropChange,
}: WebcamCropDragOptions) {
	const containerRef = useRef<HTMLDivElement | null>(null);
	const dragStateRef = useRef<DragState | null>(null);
	const pendingCropRef = useRef<CropRegion | null>(null);
	const pendingFrameRef = useRef<number | null>(null);
	const [activeHandle, setActiveHandle] = useState<CropHandle | null>(null);
	const [draftVisualCrop, setDraftVisualCrop] = useState<CropRegion | null>(null);
	const crop = draftVisualCrop ?? visualCrop;

	const cancelPendingCommit = () => {
		if (pendingFrameRef.current !== null) {
			cancelAnimationFrame(pendingFrameRef.current);
			pendingFrameRef.current = null;
		}
	};
	const flushPendingCommit = () => {
		const nextCrop = pendingCropRef.current;
		if (!nextCrop) {
			return;
		}
		cancelPendingCommit();
		pendingCropRef.current = null;
		onCropChange(nextCrop, previewFrame);
	};

	const commitVisualCrop = (nextVisualCrop: CropRegion, immediate = false) => {
		const nextCrop = mirrored
			? flipCropHorizontally(nextVisualCrop)
			: normalizeWebcamCropRegion(nextVisualCrop);
		if (immediate) {
			cancelPendingCommit();
			pendingCropRef.current = null;
			onCropChange(nextCrop, previewFrame);
			return;
		}

		pendingCropRef.current = nextCrop;
		if (pendingFrameRef.current !== null) {
			return;
		}
		pendingFrameRef.current = requestAnimationFrame(() => {
			pendingFrameRef.current = null;
			flushPendingCommit();
		});
	};

	useEffect(() => {
		return () => {
			if (pendingFrameRef.current !== null) {
				cancelAnimationFrame(pendingFrameRef.current);
			}
		};
	}, []);

	const getPointerPosition = (event: React.PointerEvent<HTMLElement>) => {
		const rect = containerRef.current?.getBoundingClientRect();
		if (!rect || rect.width <= 0 || rect.height <= 0) {
			return null;
		}

		return {
			x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
			y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
		};
	};

	const handlePointerDown = (event: React.PointerEvent<HTMLElement>, handle: CropHandle) => {
		const pointer = getPointerPosition(event);
		if (!pointer) {
			return;
		}

		event.preventDefault();
		event.stopPropagation();
		dragStateRef.current = {
			handle,
			startX: pointer.x,
			startY: pointer.y,
			initialCrop: crop,
		};
		setActiveHandle(handle);

		try {
			containerRef.current?.setPointerCapture(event.pointerId);
		} catch {
			/* Pointer capture can fail if the drag started outside the control. */
		}
	};

	const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
		const dragState = dragStateRef.current;
		if (!dragState) {
			return;
		}

		const pointer = getPointerPosition(event);
		if (!pointer) {
			return;
		}

		const nextVisualCrop = resizeCrop(
			dragState.initialCrop,
			dragState.handle,
			pointer.x - dragState.startX,
			pointer.y - dragState.startY,
		);
		setDraftVisualCrop(nextVisualCrop);
		commitVisualCrop(nextVisualCrop);
	};

	const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
		if (dragStateRef.current) {
			try {
				containerRef.current?.releasePointerCapture(event.pointerId);
			} catch {
				/* Pointer capture may already be released while ending the drag. */
			}
		}
		flushPendingCommit();
		dragStateRef.current = null;
		setDraftVisualCrop(null);
		setActiveHandle(null);
	};

	const handleKeyboardAdjust = (event: React.KeyboardEvent<HTMLElement>, handle: CropHandle) => {
		const delta = getKeyboardCropDelta(event);
		if (!delta) {
			return;
		}
		event.preventDefault();
		event.stopPropagation();
		commitVisualCrop(resizeCrop(crop, handle, delta.x, delta.y), true);
	};

	return {
		containerRef,
		crop,
		activeHandle,
		setActiveHandle,
		handlePointerDown,
		handlePointerMove,
		endDrag,
		handleKeyboardAdjust,
	};
}
