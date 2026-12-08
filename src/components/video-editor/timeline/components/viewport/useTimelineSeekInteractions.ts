import { useTimelineContext } from "dnd-timeline";
import { type MouseEvent, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { type ClipPresentation, getTimeAtClipSeam } from "../../core/clipPresentation";

/** Clicks on the track header column must not seek or clear the selection. */
function isTrackHeaderTarget(target: EventTarget | null) {
	return target instanceof Element && Boolean(target.closest("[data-timeline-track-header]"));
}

function isTimelineItemTarget(target: EventTarget | null) {
	return Boolean((target as Element).closest("[data-timeline-item]"));
}

interface TimelineSeekInteractionsParams {
	timelineRef: RefObject<HTMLDivElement | null>;
	clipPresentation: ClipPresentation[];
	videoDurationMs: number;
	onSeek?: (time: number) => void;
	onClearBlockSelection?: () => void;
}

/**
 * Click and drag on the timeline's empty space: clears the block selection and seeks, then
 * keeps seeking (once per frame) while the button is held.
 */
export function useTimelineSeekInteractions({
	timelineRef,
	clipPresentation,
	videoDurationMs,
	onSeek,
	onClearBlockSelection,
}: TimelineSeekInteractionsParams) {
	const { sidebarWidth, direction, range, pixelsToValue } = useTimelineContext();
	const [isSeeking, setIsSeeking] = useState(false);
	const seekRafRef = useRef<number | null>(null);
	const pendingSeekClientXRef = useRef<number | null>(null);

	/** Pixels from the start of the lanes (past the track headers), or < 0 over a header. */
	const getContentX = useCallback(
		(clientX: number, rect: DOMRect) =>
			direction === "rtl"
				? rect.right - sidebarWidth - clientX
				: clientX - rect.left - sidebarWidth,
		[direction, sidebarWidth],
	);

	const handleTimelineClick = useCallback(
		(e: MouseEvent<HTMLDivElement>) => {
			if (isSeeking || isTimelineItemTarget(e.target)) return;
			if (isTrackHeaderTarget(e.target)) return;
			if (!onSeek || videoDurationMs <= 0) return;
			const clickX = getContentX(e.clientX, e.currentTarget.getBoundingClientRect());
			if (clickX < 0) return;

			onClearBlockSelection?.();
			const relativeMs = pixelsToValue(clickX);
			const absoluteMs = Math.max(0, Math.min(range.start + relativeMs, videoDurationMs));
			onSeek(getTimeAtClipSeam(absoluteMs, clipPresentation) / 1000);
		},
		[
			isSeeking,
			clipPresentation,
			onSeek,
			onClearBlockSelection,
			videoDurationMs,
			getContentX,
			range.start,
			pixelsToValue,
		],
	);

	const getAbsoluteMsFromClientX = useCallback(
		(clientX: number, rect: DOMRect) => {
			const relativeMs = pixelsToValue(getContentX(clientX, rect));
			return getTimeAtClipSeam(
				Math.max(0, Math.min(range.start + relativeMs, videoDurationMs)),
				clipPresentation,
			);
		},
		[getContentX, pixelsToValue, range.start, videoDurationMs, clipPresentation],
	);

	const handleTimelineMouseDown = useCallback(
		(e: MouseEvent<HTMLDivElement>) => {
			if (e.button !== 0 || !onSeek || videoDurationMs <= 0 || !timelineRef.current) return;
			if (isTimelineItemTarget(e.target)) return;
			if (isTrackHeaderTarget(e.target)) return;
			const rect = timelineRef.current.getBoundingClientRect();
			// Above the track headers there is no time to seek to.
			if (getContentX(e.clientX, rect) < 0) return;

			onClearBlockSelection?.();
			onSeek(getAbsoluteMsFromClientX(e.clientX, rect) / 1000);
			setIsSeeking(true);
			e.preventDefault();
		},
		[
			getContentX,
			getAbsoluteMsFromClientX,
			onClearBlockSelection,
			onSeek,
			timelineRef,
			videoDurationMs,
		],
	);

	useEffect(() => {
		if (!isSeeking) return;

		const cancelPendingFrame = () => {
			if (seekRafRef.current !== null) {
				cancelAnimationFrame(seekRafRef.current);
				seekRafRef.current = null;
			}
		};

		const flushSeek = () => {
			seekRafRef.current = null;
			if (!onSeek || !timelineRef.current || pendingSeekClientXRef.current === null) return;
			const rect = timelineRef.current.getBoundingClientRect();
			onSeek(getAbsoluteMsFromClientX(pendingSeekClientXRef.current, rect) / 1000);
		};

		const handleMouseMove = (event: globalThis.MouseEvent) => {
			pendingSeekClientXRef.current = event.clientX;
			seekRafRef.current ??= requestAnimationFrame(flushSeek);
		};

		const handleMouseUp = () => {
			cancelPendingFrame();
			if (pendingSeekClientXRef.current !== null) {
				flushSeek();
			}
			pendingSeekClientXRef.current = null;
			setIsSeeking(false);
		};

		window.addEventListener("mousemove", handleMouseMove);
		window.addEventListener("mouseup", handleMouseUp);

		return () => {
			cancelPendingFrame();
			pendingSeekClientXRef.current = null;
			window.removeEventListener("mousemove", handleMouseMove);
			window.removeEventListener("mouseup", handleMouseUp);
		};
	}, [getAbsoluteMsFromClientX, isSeeking, onSeek, timelineRef]);

	return { handleTimelineClick, handleTimelineMouseDown };
}
