import type { CursorTelemetryPoint } from "../model/cursor";
import type { ZoomFocus } from "../model/zoom";
import type { DeicticHit } from "./speechClauses";

export interface EditorialDwellCandidate {
	timeMs: number;
	focus: ZoomFocus;
	durationMs?: number;
	strength?: number;
}

export function cursorDwellCandidates(samples: readonly CursorTelemetryPoint[]) {
	const dwells: EditorialDwellCandidate[] = [];
	let anchor: CursorTelemetryPoint | undefined;
	let last: CursorTelemetryPoint | undefined;
	function finish() {
		if (!anchor || !last || last.timeMs - anchor.timeMs < 180) return;
		dwells.push({
			timeMs: anchor.timeMs,
			durationMs: last.timeMs - anchor.timeMs,
			focus: { cx: anchor.cx, cy: anchor.cy },
		});
	}
	for (const sample of samples) {
		if (
			!anchor ||
			sample.timeMs - (last?.timeMs ?? 0) > 500 ||
			Math.hypot(sample.cx - anchor.cx, sample.cy - anchor.cy) > 0.025
		) {
			finish();
			anchor = sample;
		}
		if (sample.interactionType && sample.interactionType !== "move") {
			dwells.push({
				timeMs: sample.timeMs,
				focus: { cx: sample.cx, cy: sample.cy },
				strength: 1,
			});
		}
		last = sample;
	}
	finish();
	return dwells;
}

export function dwellNear(hit: DeicticHit, candidates: readonly EditorialDwellCandidate[]) {
	let best: EditorialDwellCandidate | undefined;
	let bestScore = -Infinity;
	for (const item of candidates) {
		const end = item.timeMs + (item.durationMs ?? 0);
		if (end < hit.startMs - 900 || item.timeMs > hit.endMs + 1400) continue;
		const distance = Math.max(0, hit.startMs - end, item.timeMs - hit.endMs);
		const score = Math.min(1, item.strength ?? 0) * 0.1 - distance / 1400;
		if (score > bestScore) {
			best = item;
			bestScore = score;
		}
	}
	return best;
}
