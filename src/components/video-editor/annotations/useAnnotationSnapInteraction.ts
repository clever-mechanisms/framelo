import { useEffect, useRef, useState } from "react";
import { resizedElementSize } from "./annotationOverlayGeometry";
import {
	buildResizeSnapSizes,
	isSnapBypassed,
	type ResizeEdges,
	resizeGuides,
	SNAP_PX,
	type SnapGuide,
	type SnapRect,
	type SnapTargets,
	snapMovingRect,
} from "./annotationSnapping";

type SnapInteraction = {
	targets: SnapTargets;
	/** Last unsnapped drag rect, or null until the pointer actually moves. */
	dragRect: SnapRect | null;
	resize: { rect: SnapRect; edges: ResizeEdges } | null;
};

type BypassEvent = Parameters<typeof isSnapBypassed>[0];

const NO_SNAP_OFFSET = { dx: 0, dy: 0 };

/**
 * Snapping state of one annotation box while it is dragged or resized: the drawn snap
 * correction, the guide lines, react-rnd's resize snap sizes and the live box size.
 *
 * Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/CanvasElementsOverlay.tsx
 * The dragged box follows the pointer unsnapped (react-draggable keeps its own
 * position); the snap correction is drawn with CSS `translate` and folded
 * into the saved position on drop.
 */
export function useAnnotationSnapInteraction({
	interactionScale,
	frameSize,
}: {
	interactionScale: number;
	frameSize: { width: number; height: number } | undefined;
}) {
	const snapInteractionRef = useRef<SnapInteraction | null>(null);
	const [isInteracting, setIsInteracting] = useState(false);
	const [snapOffset, setSnapOffset] = useState(NO_SNAP_OFFSET);
	const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
	const [resizeSnap, setResizeSnap] = useState<{ x?: number[]; y?: number[] } | null>(null);
	// Box size while a resize drag runs, so animated text re-lays out live; the
	// stored size only changes on drop. Updated at most once per animation frame.
	const [liveSize, setLiveSize] = useState<{ width: number; height: number } | null>(null);
	const pendingLiveSizeRef = useRef<{ width: number; height: number } | null>(null);
	const liveSizeFrameRef = useRef<number | null>(null);
	const snapThreshold = SNAP_PX / Math.max(0.01, interactionScale);

	const cancelLiveSizeFrame = () => {
		if (liveSizeFrameRef.current !== null) cancelAnimationFrame(liveSizeFrameRef.current);
		liveSizeFrameRef.current = null;
		pendingLiveSizeRef.current = null;
	};
	useEffect(
		() => () => {
			if (liveSizeFrameRef.current !== null) cancelAnimationFrame(liveSizeFrameRef.current);
		},
		[],
	);

	const clearSnapState = () => {
		snapInteractionRef.current = null;
		setIsInteracting(false);
		setSnapOffset(NO_SNAP_OFFSET);
		setSnapGuides([]);
		setResizeSnap(null);
		cancelLiveSizeFrame();
		setLiveSize(null);
	};

	const scheduleLiveSize = (size: { width: number; height: number }) => {
		pendingLiveSizeRef.current = size;
		if (liveSizeFrameRef.current !== null) return;
		liveSizeFrameRef.current = requestAnimationFrame(() => {
			liveSizeFrameRef.current = null;
			const pending = pendingLiveSizeRef.current;
			pendingLiveSizeRef.current = null;
			if (pending) setLiveSize(pending);
		});
	};

	/** Snapped correction for a dragged rect, kept inside the drag bounds. */
	const resolveDragSnap = (rect: SnapRect, bypass: boolean) => {
		const interaction = snapInteractionRef.current;
		if (bypass || !interaction) return { ...NO_SNAP_OFFSET, guides: [] };
		const snap = snapMovingRect(rect, interaction.targets, snapThreshold, snapThreshold);
		if (!frameSize) return snap;
		const clampAxis = (start: number, delta: number, size: number, max: number) =>
			Math.min(Math.max(start + delta, 0), Math.max(0, max - size)) - start;
		return {
			dx: clampAxis(rect.x, snap.dx, rect.w, frameSize.width),
			dy: clampAxis(rect.y, snap.dy, rect.h, frameSize.height),
			guides: snap.guides,
		};
	};

	const applySnapBypass = (bypass: boolean) => {
		const interaction = snapInteractionRef.current;
		if (!interaction) return;
		if (interaction.resize) {
			const { rect, edges } = interaction.resize;
			setResizeSnap(bypass ? null : buildResizeSnapSizes(rect, edges, interaction.targets));
			if (bypass) setSnapGuides([]);
			return;
		}
		if (interaction.dragRect) {
			const snap = resolveDragSnap(interaction.dragRect, bypass);
			setSnapOffset({ dx: snap.dx, dy: snap.dy });
			setSnapGuides(snap.guides);
		}
	};
	const applySnapBypassRef = useRef(applySnapBypass);
	applySnapBypassRef.current = applySnapBypass;

	// Pressing/releasing the bypass modifier mid-gesture updates the snap
	// without waiting for the next pointer move.
	useEffect(() => {
		if (!isInteracting) return;
		const handleKey = (event: KeyboardEvent) => {
			if (event.key !== "Meta" && event.key !== "Control") return;
			applySnapBypassRef.current(isSnapBypassed(event));
		};
		window.addEventListener("keydown", handleKey);
		window.addEventListener("keyup", handleKey);
		return () => {
			window.removeEventListener("keydown", handleKey);
			window.removeEventListener("keyup", handleKey);
		};
	}, [isInteracting]);

	const startDrag = (targets: SnapTargets) => {
		snapInteractionRef.current = { targets, dragRect: null, resize: null };
		setIsInteracting(true);
	};

	const drag = (rect: SnapRect, event: BypassEvent) => {
		const interaction = snapInteractionRef.current;
		if (!interaction) return;
		interaction.dragRect = rect;
		const snap = resolveDragSnap(rect, isSnapBypassed(event));
		setSnapOffset({ dx: snap.dx, dy: snap.dy });
		setSnapGuides(snap.guides);
	};

	/** Ends a drag; the snap correction to fold into the dropped position. */
	const finishDrag = (rect: SnapRect, event: BypassEvent) => {
		// A click without movement keeps the stored position untouched.
		const snap = snapInteractionRef.current?.dragRect
			? resolveDragSnap(rect, isSnapBypassed(event))
			: NO_SNAP_OFFSET;
		clearSnapState();
		return snap;
	};

	const startResize = (
		rect: SnapRect,
		edges: ResizeEdges,
		targets: SnapTargets,
		event: BypassEvent,
	) => {
		snapInteractionRef.current = { targets, dragRect: null, resize: { rect, edges } };
		setIsInteracting(true);
		setResizeSnap(isSnapBypassed(event) ? null : buildResizeSnapSizes(rect, edges, targets));
	};

	const resize = (
		event: BypassEvent,
		element: HTMLElement,
		position: { x: number; y: number },
		tracksLiveSize: boolean,
	) => {
		const interaction = snapInteractionRef.current;
		if (!interaction?.resize) return;
		const bypass = isSnapBypassed(event);
		if (bypass !== (resizeSnap === null)) applySnapBypass(bypass);
		const size = resizedElementSize(element);
		if (tracksLiveSize) scheduleLiveSize(size);
		setSnapGuides(
			bypass
				? []
				: resizeGuides(
						{ x: position.x, y: position.y, w: size.width, h: size.height },
						interaction.resize.edges,
						interaction.targets,
					),
		);
	};

	return {
		isInteracting,
		snapOffset,
		snapGuides,
		resizeSnap,
		liveSize,
		snapThreshold,
		startDrag,
		drag,
		finishDrag,
		startResize,
		resize,
		finishResize: clearSnapState,
	};
}
