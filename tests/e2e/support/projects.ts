import fs from "node:fs/promises";

/**
 * A `.frame` project file as the editor saves it (src/lib/project/projectPersistence.ts):
 * the source video and the editor's state. Fields left out get the editor's defaults on load, the
 * same as a project saved by an older version.
 */
export async function writeProject(
	target: string,
	videoPath: string,
	editor: Record<string, unknown>,
): Promise<string> {
	await fs.writeFile(target, JSON.stringify({ version: 2, videoPath, editor }, null, "\t"));
	return target;
}

/** A 2×2 red PNG, the content of an image annotation. */
export const RED_PIXEL_PNG =
	"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGP4z8DwH4QZYAwAR8oH+WdZbrcAAAAASUVORK5CYII=";

/** An annotation on screen from `startMs` to `endMs`; `fields` sets its type and content. */
export function annotation(
	id: string,
	startMs: number,
	endMs: number,
	fields: Record<string, unknown>,
) {
	return {
		id,
		startMs,
		endMs,
		content: "",
		position: { x: 20, y: 20 },
		size: { width: 30, height: 20 },
		...fields,
	};
}

/** Key presses as the keystroke recorder writes them next to a recording. */
export async function writeKeystrokes(
	videoPath: string,
	keys: { timeMs: number; code: string; key: string }[],
) {
	const events = keys.flatMap(({ timeMs, code, key }) => [
		{ timeMs, type: "down", code, key, modifiers: ["meta"] },
		{ timeMs: timeMs + 80, type: "up", code, key, modifiers: ["meta"] },
	]);
	await fs.writeFile(`${videoPath}.keystrokes.json`, JSON.stringify({ version: 1, events }));
}

/**
 * Cursor telemetry as the recorder writes it next to a recording (`<video>.cursor.json`):
 * `points` are [timeMs, cx, cy] in 0–1 video coordinates, and the cursor clicks at `clicksMs`.
 */
export async function writeCursorTelemetry(
	videoPath: string,
	points: [timeMs: number, cx: number, cy: number][],
	clicksMs: number[] = [],
) {
	const samples = points.map(([timeMs, cx, cy]) => ({
		timeMs,
		cx,
		cy,
		interactionType: clicksMs.includes(timeMs) ? "click" : "move",
		cursorType: "arrow",
	}));
	await fs.writeFile(`${videoPath}.cursor.json`, JSON.stringify({ version: 2, samples }));
}
