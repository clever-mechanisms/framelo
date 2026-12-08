import { resolveAnnotationAtTime } from "@/lib/scene/frame/annotationMask";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import { isAnnotationMountedInPreview } from "../textFx/previewMount";
import { AnnotationOverlay } from "./AnnotationOverlay";

// The annotations on the preview, as DOM elements that follow the composed camera.

const IDENTITY_SCENE_TRANSFORM = { scale: 1, x: 0, y: 0 };

/** The preview's annotation selection and its edit callbacks. */
export interface PreviewAnnotationCallbacks {
	selectedAnnotationId?: string | null;
	onSelectAnnotation?: (id: string | null) => void;
	onAnnotationPositionChange?: (id: string, position: { x: number; y: number }) => void;
	onAnnotationSizeChange?: (id: string, size: { width: number; height: number }) => void;
}

export function PreviewAnnotationLayer({
	annotations,
	timelineTime,
	isPlaying,
	selectedAnnotationId,
	onSelectAnnotation,
	onPositionChange,
	onSizeChange,
	sceneTransform,
	recordingRect,
	overlayWidth,
	overlayHeight,
}: {
	annotations: AnnotationRegion[];
	/** Timeline time in seconds. */
	timelineTime: number;
	isPlaying: boolean;
	selectedAnnotationId?: string | null;
	onSelectAnnotation?: (id: string | null) => void;
	onPositionChange?: (id: string, position: { x: number; y: number }) => void;
	onSizeChange?: (id: string, size: { width: number; height: number }) => void;
	/** The applied camera (the layer moves with it). */
	sceneTransform: { scale: number; x: number; y: number };
	/** The video rect on the stage. */
	recordingRect: { x: number; y: number; width: number; height: number };
	/** Overlay size as it was last laid out. */
	overlayWidth: number | undefined;
	overlayHeight: number | undefined;
}) {
	const timeMs = Math.round(timelineTime * 1000);
	const frameSize = { width: overlayWidth || 800, height: overlayHeight || 600 };
	const rect = {
		x: recordingRect.x,
		y: recordingRect.y,
		width: recordingRect.width || frameSize.width,
		height: recordingRect.height || frameSize.height,
	};
	const sorted = (annotations || [])
		.filter((annotation) => isAnnotationMountedInPreview(annotation, timeMs, isPlaying))
		.sort((a, b) => a.zIndex - b.zIndex);

	const handleAnnotationClick = (clickedId: string) => {
		if (!onSelectAnnotation) return;

		if (clickedId === selectedAnnotationId && sorted.length > 1) {
			const currentIndex = sorted.findIndex((a) => a.id === clickedId);
			const nextIndex = (currentIndex + 1) % sorted.length;
			onSelectAnnotation(sorted[nextIndex].id);
		} else {
			onSelectAnnotation(clickedId);
		}
	};

	return (
		<div
			className="absolute inset-0"
			style={{
				pointerEvents: "none",
				transform: `matrix(${sceneTransform.scale}, 0, 0, ${sceneTransform.scale}, ${sceneTransform.x}, ${sceneTransform.y})`,
				transformOrigin: "top left",
			}}
		>
			<div
				className="absolute"
				style={{
					pointerEvents: "none",
					left: 0,
					top: 0,
					width: frameSize.width,
					height: frameSize.height,
				}}
			>
				{sorted.map((annotation) => (
					<AnnotationOverlay
						key={annotation.id}
						annotation={resolveAnnotationAtTime(annotation, timeMs)}
						isSelected={annotation.id === selectedAnnotationId}
						containerWidth={rect.width}
						containerHeight={rect.height}
						recordingRect={rect}
						sceneTransform={IDENTITY_SCENE_TRANSFORM}
						interactionScale={sceneTransform.scale}
						onPositionChange={(id, position) => onPositionChange?.(id, position)}
						onSizeChange={(id, size) => onSizeChange?.(id, size)}
						onClick={handleAnnotationClick}
						zIndex={annotation.zIndex}
						isSelectedBoost={annotation.id === selectedAnnotationId}
						frameSize={frameSize}
						snapPeers={sorted}
						playheadTimeMs={timelineTime * 1000}
					/>
				))}
			</div>
		</div>
	);
}
