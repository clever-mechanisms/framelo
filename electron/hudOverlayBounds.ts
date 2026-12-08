import { clamp } from "../src/lib/valueNormalization";
export interface HudOverlayWorkArea {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface HudOverlayPoint {
	x: number;
	y: number;
}

/** Edges of a rectangle relative to an origin (CSS-style, not width/height). */
export interface HudOverlayEdges {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

export interface HudOverlayLayout {
	/** Native window bounds. */
	bounds: HudOverlayWorkArea;
	/**
	 * CSS translation the renderer applies to the bar so it sits where the
	 * anchor says, even when the window itself had to be clamped or is
	 * covering the whole work area.
	 */
	barOffset: HudOverlayPoint;
	fullWorkArea: boolean;
}

// Room for the labeled bar (about 950px with a screen, typical device names and
// English labels) plus its upward popovers (menu cards cap at 400px plus
// offsets) and HUD toasts, without resizing the window when a popover opens.
// The renderer shortens labels when the bar is wider than this.
const HUD_COMPACT_WIDTH_DIP = 1040;
const HUD_COMPACT_HEIGHT_DIP = 560;

export function getHudOverlayCompactSize(workArea: HudOverlayWorkArea): {
	width: number;
	height: number;
} {
	return {
		width: Math.min(workArea.width, HUD_COMPACT_WIDTH_DIP),
		height: Math.min(workArea.height, HUD_COMPACT_HEIGHT_DIP),
	};
}

/** Top-left of the bottom-centered compact HUD window for a work area. */
export function getDefaultHudOverlayAnchor(workArea: HudOverlayWorkArea): HudOverlayPoint {
	const { width, height } = getHudOverlayCompactSize(workArea);
	return {
		x: Math.round(workArea.x + (workArea.width - width) / 2),
		y: Math.round(workArea.y + workArea.height - height),
	};
}

/**
 * The anchor is where the compact HUD window would sit if nothing clamped it.
 * The bar is laid out at the bottom center of that virtual rect. In compact
 * mode the native window is clamped into the work area and the remainder
 * becomes a CSS offset; in full-work-area mode (floating webcam preview) the
 * window covers the work area and the whole displacement is a CSS offset.
 */
export function resolveHudOverlayLayout({
	workArea,
	anchor,
	fullWorkArea,
}: {
	workArea: HudOverlayWorkArea;
	anchor: HudOverlayPoint | null;
	fullWorkArea: boolean;
}): HudOverlayLayout {
	const defaultAnchor = getDefaultHudOverlayAnchor(workArea);
	const virtualAnchor = anchor ?? defaultAnchor;

	if (fullWorkArea) {
		return {
			bounds: { ...workArea },
			barOffset: {
				x: virtualAnchor.x - defaultAnchor.x,
				y: virtualAnchor.y - defaultAnchor.y,
			},
			fullWorkArea: true,
		};
	}

	const { width, height } = getHudOverlayCompactSize(workArea);
	const x = clamp(virtualAnchor.x, workArea.x, workArea.x + workArea.width - width);
	const y = clamp(virtualAnchor.y, workArea.y, workArea.y + workArea.height - height);

	return {
		bounds: { x, y, width, height },
		barOffset: { x: virtualAnchor.x - x, y: virtualAnchor.y - y },
		fullWorkArea: false,
	};
}

/** Inverse of resolveHudOverlayLayout for an offset the renderer settled on. */
export function getHudOverlayAnchorFromBarOffset({
	bounds,
	workArea,
	fullWorkArea,
	barOffset,
}: {
	bounds: HudOverlayWorkArea;
	workArea: HudOverlayWorkArea;
	fullWorkArea: boolean;
	barOffset: HudOverlayPoint;
}): HudOverlayPoint {
	const origin = fullWorkArea ? getDefaultHudOverlayAnchor(workArea) : bounds;
	return {
		x: Math.round(origin.x + barOffset.x),
		y: Math.round(origin.y + barOffset.y),
	};
}

/** Keeps the bar (given relative to the anchor) fully inside the work area. */
export function clampHudOverlayAnchor(
	anchor: HudOverlayPoint,
	barEdges: HudOverlayEdges,
	workArea: HudOverlayWorkArea,
): HudOverlayPoint {
	const clampAxis = (value: number, min: number, max: number) =>
		max < min ? min : clamp(value, min, max);

	return {
		x: Math.round(
			clampAxis(
				anchor.x,
				workArea.x - barEdges.left,
				workArea.x + workArea.width - barEdges.right,
			),
		),
		y: Math.round(
			clampAxis(
				anchor.y,
				workArea.y - barEdges.top,
				workArea.y + workArea.height - barEdges.bottom,
			),
		),
	};
}
