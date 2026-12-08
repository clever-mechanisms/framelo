import { useEffect, useRef } from "react";

const DURATION_MS = 10_000;

/** Returns a pause function that cancels the frame and measures the time left. */
export function startDismissCountdown(
	remainingMs: number,
	draw: (fraction: number) => void,
	expire: () => void,
) {
	const deadline = performance.now() + remainingMs;
	const remaining = () => Math.max(0, deadline - performance.now());
	let frame: number;
	const tick = () => {
		const ms = remaining();
		draw(ms / DURATION_MS);
		if (ms > 0) frame = requestAnimationFrame(tick);
		else expire();
	};
	frame = requestAnimationFrame(tick);
	return () => {
		cancelAnimationFrame(frame);
		return remaining();
	};
}

/** Advances only while the user is away; pausing preserves the exact remaining time. */
export function useAutoDismissTimer(paused: boolean, dismiss: () => void) {
	const bar = useRef<HTMLDivElement>(null);
	const remaining = useRef(DURATION_MS);
	const latest = useRef(dismiss);
	latest.current = dismiss;
	useEffect(() => {
		if (paused) return;
		const pause = startDismissCountdown(
			remaining.current,
			(fraction) => {
				if (bar.current) bar.current.style.transform = "scaleX(" + fraction + ")";
			},
			() => latest.current(),
		);
		return () => {
			remaining.current = pause();
		};
	}, [paused]);
	return bar;
}
