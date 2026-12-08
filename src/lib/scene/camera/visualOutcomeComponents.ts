import type { ZoomFocus } from "@/lib/scene/model/zoom";
import type { NormalizedRect, VideoFrameRgba } from "./smartZoomTypes";

export const DIFF_GRID_COLS = 32;
export const DIFF_GRID_ROWS = 18;
export const CELL_COUNT = DIFF_GRID_COLS * DIFF_GRID_ROWS;

function averageCell(frame: VideoFrameRgba, col: number, row: number, grid: Float32Array) {
	const { width, height, data } = frame;
	const x0 = Math.floor((col * width) / DIFF_GRID_COLS);
	const y0 = Math.floor((row * height) / DIFF_GRID_ROWS);
	const x1 = Math.max(x0 + 1, Math.floor(((col + 1) * width) / DIFF_GRID_COLS));
	const y1 = Math.max(y0 + 1, Math.floor(((row + 1) * height) / DIFF_GRID_ROWS));
	const offset = 3 * (row * DIFF_GRID_COLS + col);
	for (let y = y0; y < y1; y++) {
		for (let x = x0; x < x1; x++) {
			const pixel = 4 * (y * width + x);
			grid[offset] += data[pixel];
			grid[offset + 1] += data[pixel + 1];
			grid[offset + 2] += data[pixel + 2];
		}
	}
	const divisor = 255 * (x1 - x0) * (y1 - y0);
	for (let c = 0; c < 3; c++) grid[offset + c] /= divisor;
}
export function downsampleFrameToRgbGrid(frame: VideoFrameRgba) {
	const grid = new Float32Array(CELL_COUNT * 3);
	for (let row = 0; row < DIFF_GRID_ROWS; row++) {
		for (let col = 0; col < DIFF_GRID_COLS; col++) averageCell(frame, col, row, grid);
	}
	return grid;
}
export function gridDelta(first: Float32Array, second: Float32Array, threshold: number) {
	const weights = new Float32Array(CELL_COUNT);
	let changed = 0;
	for (let i = 0; i < CELL_COUNT; i++) {
		const j = i * 3;
		const delta = Math.max(
			Math.abs(first[j] - second[j]),
			Math.abs(first[j + 1] - second[j + 1]),
			Math.abs(first[j + 2] - second[j + 2]),
		);
		if (delta < threshold) continue;
		weights[i] = delta;
		changed++;
	}
	return { weights, coverage: changed / CELL_COUNT };
}

export function rectCenter(r: NormalizedRect): ZoomFocus {
	return { cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
}
export function edgeDistance(p: ZoomFocus, r: NormalizedRect) {
	return Math.hypot(
		Math.max(0, r.x - p.cx, p.cx - r.x - r.width),
		Math.max(0, r.y - p.cy, p.cy - r.y - r.height),
	);
}
function unionRect(a: NormalizedRect, b: NormalizedRect): NormalizedRect {
	const x = Math.min(a.x, b.x),
		y = Math.min(a.y, b.y);
	return {
		x,
		y,
		width: Math.max(a.x + a.width, b.x + b.width) - x,
		height: Math.max(a.y + a.height, b.y + b.height) - y,
	};
}
interface Component {
	bounds: NormalizedRect;
	weight: number;
}
const neighbors = Array.from({ length: 9 }, (_, i) => [(i % 3) - 1, Math.floor(i / 3) - 1]).filter(
	([x, y]) => x || y,
);
function enqueueNeighbors(cell: number, remaining: Float32Array, stack: number[]) {
	const x = cell % DIFF_GRID_COLS,
		y = Math.floor(cell / DIFF_GRID_COLS);
	for (const [dx, dy] of neighbors) {
		const nx = x + dx,
			ny = y + dy;
		if (nx < 0 || nx >= DIFF_GRID_COLS || ny < 0 || ny >= DIFF_GRID_ROWS) continue;
		const next = ny * DIFF_GRID_COLS + nx;
		if (remaining[next] > 0) {
			stack.push(next);
			remaining[next] = 0;
		}
	}
}
function flood(seed: number, remaining: Float32Array, weights: Float32Array) {
	const stack = [seed];
	remaining[seed] = 0;
	let cells = 0,
		weight = 0;
	let x0 = DIFF_GRID_COLS,
		y0 = DIFF_GRID_ROWS,
		x1 = 0,
		y1 = 0;
	while (stack.length) {
		const cell = stack.pop() as number;
		const x = cell % DIFF_GRID_COLS,
			y = Math.floor(cell / DIFF_GRID_COLS);
		x0 = Math.min(x0, x);
		y0 = Math.min(y0, y);
		x1 = Math.max(x1, x + 1);
		y1 = Math.max(y1, y + 1);
		cells++;
		weight += weights[cell];
		enqueueNeighbors(cell, remaining, stack);
	}
	return {
		cells,
		weight,
		bounds: {
			x: x0 / DIFF_GRID_COLS,
			y: y0 / DIFF_GRID_ROWS,
			width: (x1 - x0) / DIFF_GRID_COLS,
			height: (y1 - y0) / DIFF_GRID_ROWS,
		},
	};
}
export function gridComponents(weights: Float32Array): Component[] {
	const remaining = weights.slice();
	const components: Component[] = [];
	for (let i = 0; i < CELL_COUNT; i++) {
		if (!remaining[i]) continue;
		const component = flood(i, remaining, weights);
		if (component.cells >= 3) components.push(component);
	}
	return components;
}
function isClockStrip(r: NormalizedRect, point: ZoomFocus) {
	const narrowClock = r.y < 0.04 && r.height < 0.08 && r.width < 0.2;
	return narrowClock || (r.y + r.height < 0.08 && point.cy > 0.12);
}
function adjacent(a: NormalizedRect, b: NormalizedRect) {
	return (
		Math.hypot(
			Math.max(0, a.x - b.x - b.width, b.x - a.x - a.width),
			Math.max(0, a.y - b.y - b.height, b.y - a.y - a.height),
		) <= 0.06
	);
}
function mergeSiblings(components: Component[]) {
	const merged: Component[] = [];
	for (const component of components) {
		let { bounds, weight } = component;
		for (let i = merged.length - 1; i >= 0; i--) {
			if (!adjacent(merged[i].bounds, bounds)) continue;
			bounds = unionRect(bounds, merged[i].bounds);
			weight += merged[i].weight;
			merged.splice(i, 1);
			i = merged.length;
		}
		merged.push({ bounds, weight });
	}
	return merged;
}
export function winningComponent(components: Component[], point: ZoomFocus, minWeight = 0) {
	const significant = components.filter(
		({ bounds }) => bounds.width > 0 && bounds.height > 0 && !isClockStrip(bounds, point),
	);
	let winner: NormalizedRect | null = null;
	let best = 0;
	for (const { bounds, weight } of mergeSiblings(significant)) {
		if (weight < minWeight) continue;
		const score = weight * (1 + 0.6 * Math.max(0, 1 - edgeDistance(point, bounds) * 2));
		if (score > best) {
			best = score;
			winner = bounds;
		}
	}
	return winner;
}
