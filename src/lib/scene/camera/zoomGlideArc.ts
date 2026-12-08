import type { ZoomFocus } from "../model/zoom";

export function sampleZoomGlide(
	from: ZoomFocus,
	to: ZoomFocus,
	scaleA: number,
	scaleB: number,
	gapMs: number,
	progress: number,
) {
	const dx = to.cx - from.cx;
	const dy = to.cy - from.cy;
	const distance = Math.hypot(dx, dy);
	if (distance > 0.7 && gapMs > 700) return null;
	const u = Math.max(0, Math.min(1, progress));
	const eased = u * u * u * (u * (u * 6 - 15) + 10);
	const width = (1 - eased) / scaleA + eased / scaleB;
	const midScale = Math.max(1.15, Math.min(scaleA, scaleB) * (1 - 0.5 * distance));
	const arc = distance > 0.3 ? Math.sin(Math.PI * u) ** 2 : 0;
	return {
		progress: eased,
		amount: 1 / (width + (1 / midScale - width) * arc),
	};
}
