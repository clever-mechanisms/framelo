// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/zoom.rs
// (calculate_follow_center).
//
// Cursor clusters for the timeline zoom camera: the cursor positions inside a zoom, grouped
// into boxes the zoomed viewport can frame; the camera re-aims when the cursor leaves one.

import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { CropRegion } from "@/lib/scene/model/framing";

/** Cursor cluster box limits, as a fraction of the visible zoomed viewport. */
const CLUSTER_WIDTH_RATIO = 0.5;
const CLUSTER_HEIGHT_RATIO = 0.7;

interface CropMap {
	offsetX: number;
	offsetY: number;
	scaleX: number;
	scaleY: number;
}

/** Raw-display cursor UV to cropped-content UV; null for the identity crop. */
export function createCropMap(crop: CropRegion | undefined): CropMap | null {
	if (!crop) return null;
	const { x, y, width, height } = crop;
	if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
	if (x === 0 && y === 0 && width >= 1 && height >= 1) return null;
	return { offsetX: x, offsetY: y, scaleX: width, scaleY: height };
}

export interface ClickCluster {
	minX: number;
	maxX: number;
	minY: number;
	maxY: number;
	startTimeMs: number;
}

function clusterCenter(cluster: ClickCluster) {
	return { x: (cluster.minX + cluster.maxX) / 2, y: (cluster.minY + cluster.maxY) / 2 };
}

function isFinitePoint(point: CursorTelemetryPoint) {
	return Number.isFinite(point.cx) && Number.isFinite(point.cy) && Number.isFinite(point.timeMs);
}

/** First index whose predicate is false (array partitioned true-then-false). */
export function partitionPoint<T>(items: readonly T[], predicate: (item: T) => boolean) {
	let lo = 0;
	let hi = items.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (predicate(items[mid])) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

/**
 * Greedily clusters every cursor sample inside a zoom's cursor-time range into boxes no
 * larger than half the zoomed viewport's width and 70 % of its height. The camera re-aims
 * whenever the cursor leaves the current box.
 */
export function buildCursorClusters(
	telemetry: readonly CursorTelemetryPoint[],
	timeOrdered: boolean,
	startMs: number,
	endMs: number,
	amount: number,
	crop: CropMap | null,
): ClickCluster[] {
	const maxWidth = CLUSTER_WIDTH_RATIO / Math.max(1, amount);
	const maxHeight = CLUSTER_HEIGHT_RATIO / Math.max(1, amount);
	const mapUv = (point: CursorTelemetryPoint) =>
		crop
			? {
					x: (point.cx - crop.offsetX) / crop.scaleX,
					y: (point.cy - crop.offsetY) / crop.scaleY,
				}
			: { x: point.cx, y: point.cy };

	let rangeMoves: readonly CursorTelemetryPoint[] = telemetry;
	let movesUntilStart: readonly CursorTelemetryPoint[] = telemetry;
	let movesFromStart: readonly CursorTelemetryPoint[] = telemetry;
	if (timeOrdered) {
		const fromStart = partitionPoint(telemetry, (point) => point.timeMs < startMs);
		const throughEnd = Math.max(
			fromStart,
			partitionPoint(telemetry, (point) => point.timeMs <= endMs),
		);
		const throughStart = partitionPoint(telemetry, (point) => point.timeMs <= startMs);
		rangeMoves = telemetry.slice(fromStart, throughEnd);
		movesUntilStart = telemetry.slice(0, throughStart);
		movesFromStart = telemetry.slice(fromStart);
	}

	const inRange = rangeMoves.filter(
		(point) => isFinitePoint(point) && point.timeMs >= startMs && point.timeMs <= endMs,
	);
	let previous: CursorTelemetryPoint | undefined;
	for (let index = movesUntilStart.length - 1; index >= 0; index -= 1) {
		const point = movesUntilStart[index];
		if (isFinitePoint(point) && point.timeMs <= startMs) {
			previous = point;
			break;
		}
	}

	if (inRange.length === 0) {
		const fallback =
			previous ??
			movesFromStart.find((point) => isFinitePoint(point) && point.timeMs >= startMs);
		if (!fallback) return [];
		const { x, y } = mapUv(fallback);
		return [{ minX: x, maxX: x, minY: y, maxY: y, startTimeMs: fallback.timeMs }];
	}

	const events = previous && inRange[0].timeMs > startMs ? [previous, ...inRange] : inRange;
	const clusters: ClickCluster[] = [];
	const first = mapUv(events[0]);
	let current: ClickCluster = {
		minX: first.x,
		maxX: first.x,
		minY: first.y,
		maxY: first.y,
		startTimeMs: events[0].timeMs,
	};
	for (let index = 1; index < events.length; index += 1) {
		const { x, y } = mapUv(events[index]);
		const width = Math.max(current.maxX, x) - Math.min(current.minX, x);
		const height = Math.max(current.maxY, y) - Math.min(current.minY, y);
		if (width <= maxWidth && height <= maxHeight) {
			current.minX = Math.min(current.minX, x);
			current.maxX = Math.max(current.maxX, x);
			current.minY = Math.min(current.minY, y);
			current.maxY = Math.max(current.maxY, y);
		} else {
			clusters.push(current);
			current = { minX: x, maxX: x, minY: y, maxY: y, startTimeMs: events[index].timeMs };
		}
	}
	clusters.push(current);
	return clusters;
}

/** The cluster the cursor is in at `timeMs` (the first one before any movement). */
export function clusterCenterAt(clusters: ClickCluster[], timeOrdered: boolean, timeMs: number) {
	if (clusters.length === 0) return null;
	if (timeOrdered) {
		const through = partitionPoint(clusters, (cluster) => cluster.startTimeMs <= timeMs);
		return clusterCenter(clusters[Math.max(0, through - 1)]);
	}
	for (let index = clusters.length - 1; index >= 0; index -= 1) {
		if (clusters[index].startTimeMs <= timeMs) return clusterCenter(clusters[index]);
	}
	return clusterCenter(clusters[0]);
}
