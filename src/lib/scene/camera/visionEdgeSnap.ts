import type {
	VisionFrameAnalysis,
	VisionNormalizedRect,
} from "../../../../shared/ipc/contract/vision";
import { clamp } from "../../valueNormalization";
import {
	nearestZoomDepth,
	resolveZoomScale,
	ZOOM_DEPTH_SCALES,
	type ZoomDepth,
	type ZoomFocus,
} from "../model/zoom";

type Framing = { focus: ZoomFocus; depth: ZoomDepth; scale?: number };
type Rect = VisionNormalizedRect;
const margin = 0.015;

function viewport(framing: Framing): Rect {
	const size = 1 / resolveZoomScale(framing);
	return {
		x: clamp(framing.focus.cx - size / 2, 0, 1 - size),
		y: clamp(framing.focus.cy - size / 2, 0, 1 - size),
		width: size,
		height: size,
	};
}

function crosses(a: Rect, b: Rect) {
	return (
		a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
	);
}

function contains(r: Rect, focus: ZoomFocus) {
	return (
		r.x <= focus.cx &&
		focus.cx <= r.x + r.width &&
		r.y <= focus.cy &&
		focus.cy <= r.y + r.height
	);
}

// Margin stops at the image boundary so a flush window edge can still fit.
function padded(r: Rect) {
	const x = Math.max(0, r.x - margin);
	const y = Math.max(0, r.y - margin);
	return {
		x,
		y,
		width: Math.min(1, r.x + r.width + margin) - x,
		height: Math.min(1, r.y + r.height + margin) - y,
	};
}

function overflow(start: number, length: number, edge: number, span: number) {
	return Math.max(0, edge - start) + Math.max(0, start + length - edge - span);
}

function clipping(r: Rect, view: Rect) {
	return (
		overflow(r.x, r.width, view.x, view.width) + overflow(r.y, r.height, view.y, view.height)
	);
}

function nudgeAxis(
	origin: number,
	size: number,
	start: number,
	length: number,
	anchor: number,
	current: number,
) {
	const farEdge = start + length - size;
	const desired = clamp(origin, Math.min(start, farEdge), Math.max(start, farEdge));
	if (desired === origin) return current;
	const initial = clamp(anchor - size / 2, 0, 1 - size);
	const shift = clamp(desired - initial, -size * 0.22, size * 0.22);
	const center = clamp(initial + size / 2 + shift, size / 2, 1 - size / 2);
	return clamp(center, anchor - size * 0.36, anchor + size * 0.36);
}

function scoreView(view: Rect, rects: Rect[], original: Rect) {
	let score = 0;
	for (const rect of rects) {
		if (crosses(rect, view) || crosses(rect, original)) score += clipping(rect, view);
	}
	return score;
}

function bestNudge(
	base: Framing,
	anchor: ZoomFocus,
	cut: Rect[],
	score: (framing: Framing) => number,
) {
	const view = viewport(base);
	let best = base;
	let penalty = score(base);
	for (const rect of cut) {
		const focus = {
			cx: nudgeAxis(view.x, view.width, rect.x, rect.width, anchor.cx, base.focus.cx),
			cy: nudgeAxis(view.y, view.height, rect.y, rect.height, anchor.cy, base.focus.cy),
		};
		const candidate: Framing = { focus, depth: base.depth, scale: base.scale };
		const next = score(candidate);
		if (next < penalty - 1e-8) {
			best = candidate;
			penalty = next;
		}
	}
	return best;
}

export function snapZoomToVisionEdges(region: Framing, frame: VisionFrameAnalysis): Framing {
	const original = viewport(region);
	const cards = frame.rectangles.filter((b) => contains(b.rect, region.focus));
	const rects = [...frame.textBlocks, ...cards].map((b) => padded(b.rect));
	const cut = rects.filter((r) => crosses(r, original) && clipping(r, original) > 1e-8);
	if (!cut.length) return region;
	const score = (candidate: Framing) => scoreView(viewport(candidate), rects, original);
	const currentScale = resolveZoomScale(region);
	const baseDepth = Math.min(region.depth, nearestZoomDepth(currentScale));
	const shallower = Math.max(1, baseDepth - 1) as ZoomDepth;
	const fitsShallower = (r: Rect) => {
		const span = Math.max(r.width, r.height);
		return span > original.width && span <= 1 / ZOOM_DEPTH_SCALES[shallower];
	};
	const candidates: Framing[] = [
		{ focus: region.focus, depth: region.depth, scale: region.scale },
	];
	if (ZOOM_DEPTH_SCALES[shallower] < currentScale - 1e-6 && cut.some(fitsShallower)) {
		candidates.push({ focus: region.focus, depth: shallower, scale: undefined });
	}
	let best = region;
	for (const start of candidates) {
		const first = bestNudge(start, region.focus, cut, score);
		// A second line can require an independent nudge on the other axis.
		const candidate = bestNudge(first, region.focus, cut, score);
		if (score(candidate) < score(best) - 1e-8) best = candidate;
	}
	return best;
}

function fitDepthForRect(rect: Rect): ZoomDepth {
	const span = Math.max(rect.width, rect.height) + margin * 2;
	const depths: ZoomDepth[] = [6, 5, 4, 3, 2, 1];
	return depths.find((depth) => span <= 1 / ZOOM_DEPTH_SCALES[depth]) ?? 1;
}

export function framingForLabel(label: Rect, frame: VisionFrameAnalysis): Framing {
	const enclosing = frame.rectangles
		.map((b) => b.rect)
		.filter(
			(r) =>
				r.x <= label.x &&
				r.y <= label.y &&
				r.x + r.width >= label.x + label.width &&
				r.y + r.height >= label.y + label.height &&
				Math.max(r.width, r.height) + margin * 2 <= 1 / ZOOM_DEPTH_SCALES[1],
		)
		.sort((a, b) => a.width * a.height - b.width * b.height);
	const rect = enclosing[0] ?? label;
	return {
		focus: { cx: rect.x + rect.width / 2, cy: rect.y + rect.height / 2 },
		depth: fitDepthForRect(rect),
	};
}
