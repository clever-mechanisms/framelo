import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import { buildSnapTargets, type SnapRect, type SnapTargets } from "./annotationSnapping";

export type Rect = {
	x: number;
	y: number;
	width: number;
	height: number;
};

export type SceneTransform = {
	scale: number;
	x: number;
	y: number;
};

/** The recording rectangle, or the whole container while it has no area yet. */
export function resolveRecordingRect(
	recordingRect: Rect,
	containerWidth: number,
	containerHeight: number,
): Rect {
	return recordingRect.width > 0 && recordingRect.height > 0
		? recordingRect
		: { x: 0, y: 0, width: containerWidth, height: containerHeight };
}

/** An annotation's box (percent of the recording) in the Rnd box's screen space. */
export function recordingPercentToScreenRect(
	target: Pick<AnnotationRegion, "position" | "size">,
	recordingRect: Rect,
	sceneTransform: SceneTransform,
): SnapRect {
	return {
		x:
			(recordingRect.x + (target.position.x / 100) * recordingRect.width) *
				sceneTransform.scale +
			sceneTransform.x,
		y:
			(recordingRect.y + (target.position.y / 100) * recordingRect.height) *
				sceneTransform.scale +
			sceneTransform.y,
		w: (target.size.width / 100) * recordingRect.width * sceneTransform.scale,
		h: (target.size.height / 100) * recordingRect.height * sceneTransform.scale,
	};
}

function positivePercent(value: number) {
	if (!Number.isFinite(value)) {
		return 0;
	}

	return Math.max(1, value);
}

/** A dropped screen-space box back in percent of the recording (size at least 1%). */
export function screenRectToRecordingPercent(
	rect: Rect,
	recordingRect: Rect,
	sceneTransform: SceneTransform,
) {
	const nextSceneX = (rect.x - sceneTransform.x) / sceneTransform.scale;
	const nextSceneY = (rect.y - sceneTransform.y) / sceneTransform.scale;
	const nextSceneWidth = rect.width / sceneTransform.scale;
	const nextSceneHeight = rect.height / sceneTransform.scale;

	return {
		position: {
			x: ((nextSceneX - recordingRect.x) / Math.max(1, recordingRect.width)) * 100,
			y: ((nextSceneY - recordingRect.y) / Math.max(1, recordingRect.height)) * 100,
		},
		size: {
			width: positivePercent((nextSceneWidth / Math.max(1, recordingRect.width)) * 100),
			height: positivePercent((nextSceneHeight / Math.max(1, recordingRect.height)) * 100),
		},
	};
}

/**
 * Frame edges/centers, the recording's edges/centers and every other visible
 * annotation, all in the Rnd box's coordinate space.
 */
export function collectAnnotationSnapTargets(options: {
	annotationId: string;
	frameSize: { width: number; height: number } | undefined;
	containerWidth: number;
	containerHeight: number;
	recordingRect: Rect;
	sceneTransform: SceneTransform;
	snapPeers: AnnotationRegion[] | undefined;
}): SnapTargets {
	const { frameSize, recordingRect, sceneTransform } = options;
	const frame: SnapRect = frameSize
		? { x: 0, y: 0, w: frameSize.width, h: frameSize.height }
		: {
				x: sceneTransform.x,
				y: sceneTransform.y,
				w: options.containerWidth * sceneTransform.scale,
				h: options.containerHeight * sceneTransform.scale,
			};
	const others: SnapRect[] = [
		{
			x: recordingRect.x * sceneTransform.scale + sceneTransform.x,
			y: recordingRect.y * sceneTransform.scale + sceneTransform.y,
			w: recordingRect.width * sceneTransform.scale,
			h: recordingRect.height * sceneTransform.scale,
		},
	];
	for (const peer of options.snapPeers ?? []) {
		if (peer.id !== options.annotationId) {
			others.push(recordingPercentToScreenRect(peer, recordingRect, sceneTransform));
		}
	}
	return buildSnapTargets(frame, others);
}

/** re-resizable writes fractional px sizes to the element style; offsetWidth/Height round them. */
export function resizedElementSize(element: HTMLElement) {
	const width = Number.parseFloat(element.style.width);
	const height = Number.parseFloat(element.style.height);
	return {
		width: Number.isFinite(width) ? width : element.offsetWidth,
		height: Number.isFinite(height) ? height : element.offsetHeight,
	};
}
