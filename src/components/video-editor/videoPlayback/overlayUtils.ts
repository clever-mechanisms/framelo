import { clampFocusToScale } from "@/lib/scene/camera/focusUtils";
import {
	clampZoomScale,
	MAX_ZOOM_SCALE,
	resolveZoomScale,
	type ZoomFocus,
	type ZoomRegion,
} from "@/lib/scene/model/zoom";

type Rect = { x: number; y: number; width: number; height: number };
export type FrameCorner = "nw" | "ne" | "sw" | "se";

type FocusChange = (id: string, focus: ZoomFocus) => void;
type ZoomScaleChange = (id: string, scale: number, focus?: ZoomFocus) => void;

// Existing playback hosts pass the editor's focus command. The selected zoom panel
// supplies its scale command for that same editor without coupling playback to the store.
const editorScaleHandlers = new WeakMap<FocusChange, ZoomScaleChange>();

export function bindZoomScaleChange(focusChange: FocusChange, scaleChange: ZoomScaleChange) {
	editorScaleHandlers.set(focusChange, scaleChange);
	return () => {
		if (editorScaleHandlers.get(focusChange) === scaleChange)
			editorScaleHandlers.delete(focusChange);
	};
}

export function previewScaleHandler(focusChange: FocusChange, supplied?: ZoomScaleChange) {
	return supplied ?? editorScaleHandlers.get(focusChange);
}

export function computeFramingBoxRect(mask: Rect, focus: ZoomFocus, scale: number): Rect {
	const { cx, cy } = clampFocusToScale(focus, scale);
	const width = mask.width / scale;
	const height = mask.height / scale;
	return {
		x: mask.x + cx * mask.width - width / 2,
		y: mask.y + cy * mask.height - height / 2,
		width,
		height,
	};
}

export function frameGrabOffset(box: Rect, x: number, y: number, corner?: FrameCorner) {
	const inside = x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
	if (!corner && !inside) return { offsetX: 0, offsetY: 0, centerAtPointer: true };
	const fx = corner ? Number(corner.endsWith("e")) : 0.5;
	const fy = corner ? Number(corner.startsWith("s")) : 0.5;
	return {
		offsetX: x - box.x - box.width * fx,
		offsetY: y - box.y - box.height * fy,
		centerAtPointer: false,
	};
}

/** Project the pointer onto the frame diagonal in screen pixels and hold the opposite corner fixed. */
export function computeResizedZoomFrame(
	mask: Rect,
	box: Rect,
	corner: FrameCorner,
	x: number,
	y: number,
) {
	const sx = corner.endsWith("e") ? 1 : -1;
	const sy = corner.startsWith("s") ? 1 : -1;
	const ax = box.x + (sx < 0 ? box.width : 0);
	const ay = box.y + (sy < 0 ? box.height : 0);
	const width =
		((x - ax) * sx * mask.width + (y - ay) * sy * mask.height) /
		(mask.width ** 2 + mask.height ** 2);
	const roomX = sx > 0 ? mask.x + mask.width - ax : ax - mask.x;
	const roomY = sy > 0 ? mask.y + mask.height - ay : ay - mask.y;
	const fraction = Math.max(
		1 / MAX_ZOOM_SCALE,
		Math.min(width, roomX / mask.width, roomY / mask.height),
	);
	const scale = clampZoomScale(1 / fraction);
	const focus = clampFocusToScale(
		{
			cx: (ax - mask.x) / mask.width + sx / (2 * scale),
			cy: (ay - mask.y) / mask.height + sy / (2 * scale),
		},
		scale,
	);
	return { scale, focus };
}

interface OverlayUpdateParams {
	overlayEl: HTMLDivElement;
	indicatorEl: HTMLDivElement;
	region: ZoomRegion | null;
	focusOverride?: ZoomFocus;
	baseMask: Rect;
	isPlaying: boolean;
}

export function updateOverlayIndicator({
	overlayEl,
	indicatorEl,
	region,
	focusOverride,
	baseMask,
	isPlaying,
}: OverlayUpdateParams) {
	const visible =
		region &&
		!isPlaying &&
		baseMask.width > 0 &&
		baseMask.height > 0 &&
		overlayEl.clientWidth &&
		overlayEl.clientHeight;
	indicatorEl.style.display = visible ? "block" : "none";
	overlayEl.style.pointerEvents = visible ? "auto" : "none";
	if (!visible) return;
	const box = computeFramingBoxRect(
		baseMask,
		focusOverride ?? region.focus,
		resolveZoomScale(region),
	);
	Object.assign(indicatorEl.style, {
		width: `${box.width}px`,
		height: `${box.height}px`,
		left: `${box.x}px`,
		top: `${box.y}px`,
	});
}
