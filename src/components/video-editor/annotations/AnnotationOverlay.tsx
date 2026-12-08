import { useRef } from "react";
import { Rnd } from "react-rnd";
import { type AnnotationRegion, BASE_PREVIEW_WIDTH } from "@/lib/scene/model/annotations";
import { usesTextFx } from "@/lib/scene/textFx/textFx";
import { cn } from "@/lib/utils";
import { renderAnnotationContent } from "./annotationContent";
import {
	collectAnnotationSnapTargets,
	type Rect,
	recordingPercentToScreenRect,
	resizedElementSize,
	resolveRecordingRect,
	type SceneTransform,
	screenRectToRecordingPercent,
} from "./annotationOverlayGeometry";
import { annotationBoxStyle, resizeHandleStyles, snapGuideStyle } from "./annotationOverlayStyles";
import { resizeEdgesForDirection } from "./annotationSnapping";
import { useAnnotationSnapInteraction } from "./useAnnotationSnapInteraction";

interface AnnotationOverlayProps {
	annotation: AnnotationRegion;
	isSelected: boolean;
	containerWidth: number;
	containerHeight: number;
	recordingRect: Rect;
	sceneTransform: SceneTransform;
	interactionScale?: number;
	onPositionChange: (id: string, position: { x: number; y: number }) => void;
	onSizeChange: (id: string, size: { width: number; height: number }) => void;
	onClick: (id: string) => void;
	zIndex: number;
	isSelectedBoost: boolean; // Boost z-index when selected for easy editing
	/** Size of the drag bounds parent (the snapping frame), in the same space as the Rnd box. */
	frameSize?: { width: number; height: number };
	/** Annotations visible at the playhead; the others' edges/centers become snap lines. */
	snapPeers?: AnnotationRegion[];
	/** Timeline playhead, for animated text (see AnimatedTextCanvas). */
	playheadTimeMs?: number;
}

/** Render an annotation in preview space with editor drag and resize controls. */
export function AnnotationOverlay({
	annotation,
	isSelected,
	containerWidth,
	containerHeight,
	recordingRect,
	sceneTransform,
	interactionScale = 1,
	onPositionChange,
	onSizeChange,
	onClick,
	zIndex,
	isSelectedBoost,
	frameSize,
	snapPeers,
	playheadTimeMs = 0,
}: AnnotationOverlayProps) {
	const safeRecordingRect = resolveRecordingRect(recordingRect, containerWidth, containerHeight);
	const {
		x,
		y,
		w: width,
		h: height,
	} = recordingPercentToScreenRect(annotation, safeRecordingRect, sceneTransform);
	const sizeScale = safeRecordingRect.width / BASE_PREVIEW_WIDTH;
	const blurScaleFactor = sizeScale * sceneTransform.scale;

	const isDraggingRef = useRef(false);
	const snapping = useAnnotationSnapInteraction({ interactionScale, frameSize });

	const collectSnapTargets = () =>
		collectAnnotationSnapTargets({
			annotationId: annotation.id,
			frameSize,
			containerWidth,
			containerHeight,
			recordingRect: safeRecordingRect,
			sceneTransform,
			snapPeers,
		});

	const toRecordingPercent = (rect: Rect) =>
		screenRectToRecordingPercent(rect, safeRecordingRect, sceneTransform);

	const guideThickness = 1 / Math.max(0.01, interactionScale);

	const annotationBox = (
		<Rnd
			data-annotation-id={annotation.id}
			position={{ x, y }}
			size={{ width, height }}
			scale={interactionScale}
			snap={snapping.resizeSnap ?? undefined}
			snapGap={snapping.snapThreshold}
			onDragStart={() => {
				isDraggingRef.current = true;
				snapping.startDrag(collectSnapTargets());
			}}
			onDrag={(e, d) => {
				snapping.drag({ x: d.x, y: d.y, w: width, h: height }, e);
			}}
			onDragStop={(e, d) => {
				const snap = snapping.finishDrag({ x: d.x, y: d.y, w: width, h: height }, e);
				const next = toRecordingPercent({
					x: d.x + snap.dx,
					y: d.y + snap.dy,
					width,
					height,
				});
				onPositionChange(annotation.id, next.position);

				// Reset dragging flag after a short delay to prevent click event
				setTimeout(() => {
					isDraggingRef.current = false;
				}, 100);
			}}
			onResizeStart={(e, direction, ref) => {
				// re-resizable measures the start size with offsetWidth/Height, so
				// anchor the snap sizes on the same rounded values.
				const rect = { x, y, w: ref.offsetWidth, h: ref.offsetHeight };
				snapping.startResize(
					rect,
					resizeEdgesForDirection(direction),
					collectSnapTargets(),
					e,
				);
			}}
			onResize={(e, _direction, ref, _delta, position) => {
				snapping.resize(
					e,
					ref,
					position,
					annotation.type === "text" && usesTextFx(annotation),
				);
			}}
			onResizeStop={(_e, _direction, ref, _delta, position) => {
				snapping.finishResize();
				const size = resizedElementSize(ref);
				const next = toRecordingPercent({
					x: position.x,
					y: position.y,
					width: size.width,
					height: size.height,
				});
				onPositionChange(annotation.id, next.position);
				onSizeChange(annotation.id, next.size);
			}}
			onClick={() => {
				if (isDraggingRef.current) return;
				onClick(annotation.id);
			}}
			bounds="parent"
			className={cn(
				// Only the selection ring animates; position and size follow the pointer exactly.
				"cursor-move transition-[box-shadow,border-color] duration-150",
				isSelected && "ring-2 ring-accent ring-offset-2 ring-offset-transparent",
			)}
			style={annotationBoxStyle({
				isSelected,
				isSelectedBoost,
				zIndex,
				isInteracting: snapping.isInteracting,
				snapOffset: snapping.snapOffset,
			})}
			enableResizing={isSelected}
			disableDragging={!isSelected}
			resizeHandleStyles={resizeHandleStyles(isSelected)}
		>
			<div
				className={cn(
					"w-full h-full rounded-lg",
					annotation.type !== "blur" && "bg-transparent",
				)}
			>
				{renderAnnotationContent({
					annotation,
					width,
					height,
					liveSize: snapping.liveSize,
					sizeScale,
					blurScaleFactor,
					interactionScale,
					playheadTimeMs,
				})}
			</div>
		</Rnd>
	);

	return (
		<>
			{annotationBox}
			{snapping.snapGuides.map((guide) => (
				<div
					key={`${guide.axis}-${guide.pos}`}
					data-annotation-snap-guide={guide.axis}
					// A fixed guide hue on purpose, not the accent: guides run along the accent
					// selection outline and over any wallpaper, so they need their own color.
					className="absolute bg-[#FF3B6B]"
					style={snapGuideStyle(guide, guideThickness, zIndex)}
				/>
			))}
		</>
	);
}
