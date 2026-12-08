import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
	getActivityPathForVideo,
	normalizeDirtyRectEnvelopes,
	readActivityDirtyRects,
} from "./dirtyRects";

it("sanitizes and sorts inline or sidecar damage envelopes", () => {
	const clipped = { x: -0.5, y: 0, width: 1, height: 2 };
	const entry = { timeMs: 200, totalCoverage: 2, rects: [clipped, null] };
	const transition = { timeMs: 100, totalCoverage: 0.8, rects: [], isFullScreenTransition: true };
	expect(normalizeDirtyRectEnvelopes({ dirtyRects: [entry, {}, transition] })).toEqual([
		transition,
		{ timeMs: 200, totalCoverage: 1, rects: [{ x: 0, y: 0, width: 0.5, height: 1 }] },
	]);
	expect(normalizeDirtyRectEnvelopes(null)).toEqual([]);
});

it("reads the activity file independently and tolerates missing or corrupt JSON", async () => {
	const directory = await fs.mkdtemp(join(tmpdir(), "framelo-activity-"));
	try {
		const video = join(directory, "clip.mp4");
		const path = getActivityPathForVideo(video);
		expect(path).toBe(video + ".activity.json");
		expect(await readActivityDirtyRects(video)).toEqual([]);
		await fs.writeFile(path, "{");
		expect(await readActivityDirtyRects(video)).toEqual([]);
		const event = { timeMs: 0, totalCoverage: 1, rects: [{ x: 0, y: 0, width: 1, height: 1 }] };
		await fs.writeFile(path, JSON.stringify({ version: 1, dirtyRects: [event] }));
		expect(await readActivityDirtyRects(video)).toEqual([event]);
	} finally {
		await fs.rm(directory, { recursive: true, force: true });
	}
});
