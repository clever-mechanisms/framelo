/** A recorded cursor sample, as the bridge's getCursorTelemetry returns it. */
export type CursorSample = { timeMs: number; cx: number; cy: number; interactionType?: string };

/** Moves every 100 ms from `fromMs` to `toMs`, along `path(t)` (t from 0 to 1). */
export function cursorMoves(
	fromMs: number,
	toMs: number,
	path: (t: number) => [number, number],
): CursorSample[] {
	const samples: CursorSample[] = [];
	for (let timeMs = fromMs; timeMs <= toMs; timeMs += 100) {
		const [cx, cy] = path((timeMs - fromMs) / Math.max(1, toMs - fromMs));
		samples.push({ timeMs, cx, cy, interactionType: "move" });
	}
	return samples;
}

/**
 * Clicks a person makes while demoing an app in a 6 s recording, each followed by what the
 * cursor did next: a double click, a drag that selects text, opening a dropdown, clicking into
 * a field and holding still, selecting text without a reported mouseup, and a plain click that
 * moves on.
 */
export const DEMO_CLICKS: CursorSample[] = [
	{ timeMs: 300, cx: 0.2, cy: 0.2, interactionType: "double-click" },
	{ timeMs: 1000, cx: 0.3, cy: 0.3, interactionType: "click" },
	...cursorMoves(1100, 1400, (t) => [0.3 + 0.15 * t, 0.3]),
	{ timeMs: 1450, cx: 0.45, cy: 0.3, interactionType: "mouseup" },
	{ timeMs: 2000, cx: 0.5, cy: 0.2, interactionType: "click" },
	...cursorMoves(2150, 2900, (t) => [0.5, 0.2 + 0.2 * t]),
	{ timeMs: 3200, cx: 0.6, cy: 0.6, interactionType: "click" },
	...cursorMoves(3350, 3900, () => [0.605, 0.6]),
	{ timeMs: 4200, cx: 0.2, cy: 0.8, interactionType: "click" },
	...cursorMoves(4350, 4900, (t) => [0.2 + 0.2 * t, 0.8]),
	{ timeMs: 5200, cx: 0.7, cy: 0.7, interactionType: "click" },
	...cursorMoves(5300, 5800, (t) => [0.7 + 0.1 * t, 0.7 - 0.1 * t]),
].sort((left, right) => left.timeMs - right.timeMs);
