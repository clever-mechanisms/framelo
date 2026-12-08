// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/snapping.ts
//
// Pure geometry for Figma-style alignment guides on the preview overlay. All
// rects and lines share one unit (annotation scene pixels); callers convert
// the screen-pixel snap radius into that unit before calling in.

export type SnapRect = { x: number; y: number; w: number; h: number };

type SnapLineKind = "frame-edge" | "frame-center" | "element-edge" | "element-center";

type SnapLine = {
	pos: number;
	kind: SnapLineKind;
	// Extent of the source rect along the other axis, used to draw guide spans
	// between the two aligned items.
	refStart: number;
	refEnd: number;
};

/** `v` lines are vertical (constant x), `h` lines are horizontal (constant y). */
export type SnapTargets = { v: SnapLine[]; h: SnapLine[] };

export type SnapGuide = {
	axis: "v" | "h";
	pos: number;
	start: number;
	end: number;
	kind: SnapLineKind;
};

/** Which edges of a rect move during a resize; the opposite edges stay put. */
export type ResizeEdges = { left: boolean; right: boolean; top: boolean; bottom: boolean };

/** Magnetic radius in screen (CSS) pixels. */
export const SNAP_PX = 7;

/** Lines closer than this (in the caller's unit) count as aligned when drawing resize guides. */
const ALIGNED_EPSILON = 0.5;

function rectLines(rect: SnapRect, edgeKind: SnapLineKind, centerKind: SnapLineKind) {
	const refV = { refStart: rect.y, refEnd: rect.y + rect.h };
	const refH = { refStart: rect.x, refEnd: rect.x + rect.w };
	return {
		v: [
			{ pos: rect.x, kind: edgeKind, ...refV },
			{ pos: rect.x + rect.w / 2, kind: centerKind, ...refV },
			{ pos: rect.x + rect.w, kind: edgeKind, ...refV },
		],
		h: [
			{ pos: rect.y, kind: edgeKind, ...refH },
			{ pos: rect.y + rect.h / 2, kind: centerKind, ...refH },
			{ pos: rect.y + rect.h, kind: edgeKind, ...refH },
		],
	};
}

/** A finite position and a positive size (NaN sizes are not positive). */
function isSnappableRect(rect: SnapRect): boolean {
	return Number.isFinite(rect.x) && Number.isFinite(rect.y) && rect.w > 0 && rect.h > 0;
}

/**
 * Snap lines for the frame's edges/center lines plus every other rect's
 * edges/centers. Degenerate rects (zero or non-finite size) are skipped.
 */
export function buildSnapTargets(frame: SnapRect, otherRects: SnapRect[]): SnapTargets {
	const frameLines = rectLines(frame, "frame-edge", "frame-center");
	const v: SnapLine[] = [...frameLines.v];
	const h: SnapLine[] = [...frameLines.h];

	for (const rect of otherRects) {
		if (!isSnappableRect(rect)) continue;
		const lines = rectLines(rect, "element-edge", "element-center");
		v.push(...lines.v);
		h.push(...lines.h);
	}

	return { v, h };
}

type AxisSnap = { delta: number; line: SnapLine } | null;

function snapAxis(anchors: number[], lines: SnapLine[], threshold: number): AxisSnap {
	let best: AxisSnap = null;
	let bestCost = Number.POSITIVE_INFINITY;
	for (const line of lines) {
		// Center lines win ties against edges for a Figma-like feel.
		const bias =
			line.kind === "frame-center" || line.kind === "element-center" ? threshold * 0.15 : 0;
		for (const anchor of anchors) {
			const delta = line.pos - anchor;
			if (Math.abs(delta) > threshold) continue;
			const cost = Math.abs(delta) - bias;
			if (cost < bestCost) {
				bestCost = cost;
				best = { delta, line };
			}
		}
	}
	return best;
}

function guideFor(axis: "v" | "h", line: SnapLine, rect: SnapRect): SnapGuide {
	const rectStart = axis === "v" ? rect.y : rect.x;
	const rectEnd = axis === "v" ? rect.y + rect.h : rect.x + rect.w;
	return {
		axis,
		pos: line.pos,
		kind: line.kind,
		start: Math.min(line.refStart, rectStart),
		end: Math.max(line.refEnd, rectEnd),
	};
}

/**
 * Snap a moving rect: its left/center/right x-anchors and top/center/bottom
 * y-anchors are tested independently against the vertical/horizontal lines.
 * Returns the correction to add to the rect position plus the active guides.
 */
export function snapMovingRect(
	rect: SnapRect,
	targets: SnapTargets,
	thresholdX: number,
	thresholdY: number,
): { dx: number; dy: number; guides: SnapGuide[] } {
	const sx = snapAxis([rect.x, rect.x + rect.w / 2, rect.x + rect.w], targets.v, thresholdX);
	const sy = snapAxis([rect.y, rect.y + rect.h / 2, rect.y + rect.h], targets.h, thresholdY);

	const dx = sx?.delta ?? 0;
	const dy = sy?.delta ?? 0;
	const snapped = { ...rect, x: rect.x + dx, y: rect.y + dy };

	const guides: SnapGuide[] = [];
	if (sx) guides.push(guideFor("v", sx.line, snapped));
	if (sy) guides.push(guideFor("h", sy.line, snapped));

	return { dx, dy, guides };
}

/** Map a react-rnd / re-resizable handle direction to the edges it moves. */
export function resizeEdgesForDirection(direction: string): ResizeEdges {
	const lower = direction.toLowerCase();
	return {
		left: lower.includes("left"),
		right: lower.includes("right"),
		top: lower.startsWith("top"),
		bottom: lower.startsWith("bottom"),
	};
}

/**
 * Widths/heights that put each moving edge exactly on a snap line while the
 * opposite edge stays anchored, for re-resizable's `snap` prop. An axis whose
 * edges don't move gets no list (no snapping on that axis).
 */
export function buildResizeSnapSizes(
	rect: SnapRect,
	edges: ResizeEdges,
	targets: SnapTargets,
): { x?: number[]; y?: number[] } {
	const sizes = (
		lines: SnapLine[],
		start: number,
		end: number,
		movesStart: boolean,
		movesEnd: boolean,
	) => {
		if (!movesStart && !movesEnd) return undefined;
		const values = lines
			.map((line) => (movesEnd ? line.pos - start : end - line.pos))
			.filter((value) => value > 0);
		return values.length > 0 ? values : undefined;
	};

	return {
		x: sizes(targets.v, rect.x, rect.x + rect.w, edges.left, edges.right),
		y: sizes(targets.h, rect.y, rect.y + rect.h, edges.top, edges.bottom),
	};
}

/**
 * Guides for the moving edges of a resizing rect that currently sit on a snap
 * line (i.e. the edges re-resizable just snapped).
 */
export function resizeGuides(
	rect: SnapRect,
	edges: ResizeEdges,
	targets: SnapTargets,
	tolerance = ALIGNED_EPSILON,
): SnapGuide[] {
	const guides: SnapGuide[] = [];
	const xAnchors = [...(edges.left ? [rect.x] : []), ...(edges.right ? [rect.x + rect.w] : [])];
	const yAnchors = [...(edges.top ? [rect.y] : []), ...(edges.bottom ? [rect.y + rect.h] : [])];
	const sx = xAnchors.length > 0 ? snapAxis(xAnchors, targets.v, tolerance) : null;
	const sy = yAnchors.length > 0 ? snapAxis(yAnchors, targets.h, tolerance) : null;
	if (sx) guides.push(guideFor("v", sx.line, rect));
	if (sy) guides.push(guideFor("h", sy.line, rect));
	return guides;
}

/** True when the pointer event holds the modifier that temporarily disables snapping. */
export function isSnapBypassed(event: { metaKey?: boolean; ctrlKey?: boolean } | null | undefined) {
	return Boolean(event?.metaKey || event?.ctrlKey);
}
