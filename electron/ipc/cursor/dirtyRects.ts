import fs from "node:fs/promises";
import { isFiniteNumber } from "../../../src/lib/valueNormalization";
import type { WindowBounds } from "../../ipcCore/types";
import { fields, normalizedRect } from "./semanticTelemetry";

export type DirtyRectEnvelope = {
	timeMs: number;
	rects: WindowBounds[];
	totalCoverage: number;
	isFullScreenTransition?: boolean;
};

export function getActivityPathForVideo(videoPath: string) {
	return `${videoPath}.activity.json`;
}

export function normalizeDirtyRectEnvelopes(raw: unknown): DirtyRectEnvelope[] {
	const entries = Array.isArray(raw) ? raw : fields(raw).dirtyRects;
	if (!Array.isArray(entries)) return [];
	const result: DirtyRectEnvelope[] = [];
	for (const item of entries.slice(0, 12_000)) {
		const { timeMs, rects, totalCoverage, isFullScreenTransition } = fields(item);
		if (
			!isFiniteNumber(timeMs) ||
			timeMs < 0 ||
			!isFiniteNumber(totalCoverage) ||
			!Array.isArray(rects)
		)
			continue;
		const regions = rects
			.map((rect) => normalizedRect(rect))
			.filter((r): r is WindowBounds => !!r);
		if (!regions.length && isFullScreenTransition !== true) continue;
		result.push({
			timeMs,
			rects: regions.slice(0, 8),
			totalCoverage: Math.max(0, Math.min(1, totalCoverage)),
			...(typeof isFullScreenTransition === "boolean" && { isFullScreenTransition }),
		});
	}
	return result.sort((a, b) => a.timeMs - b.timeMs);
}

export async function readActivityDirtyRects(videoPath: string) {
	try {
		const content = await fs.readFile(getActivityPathForVideo(videoPath), "utf-8");
		return normalizeDirtyRectEnvelopes(JSON.parse(content.replace(/^\uFEFF/, "")));
	} catch (error) {
		if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT")
			return [];
		throw error;
	}
}
