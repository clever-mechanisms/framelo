import { type MouseEvent, type MouseEventHandler, useCallback, useMemo, useState } from "react";
import { type ClipPresentation, getTimeAtClipSeam } from "../../core/clipPresentation";
import { DEFAULT_CAPTION_DURATION_MS } from "../../hooks/actions/useTimelineCaptionActions";

/** The lanes where hovering shows an add ghost and a click adds a block. */
export type GhostLaneKind = "zoom" | "caption";

/** Ghost length per lane, before it is clamped to the video. */
const GHOST_DURATION_MS: Record<GhostLaneKind, number> = {
	zoom: 1000,
	caption: DEFAULT_CAPTION_DURATION_MS,
};

/** The narrowest a ghost is drawn, so it stays visible when zoomed out. */
const MIN_GHOST_WIDTH_PX = 18;

type SpanResolver = (startMs: number) => { start: number; end: number } | null;

interface GhostLaneParams {
	clipPresentation?: ClipPresentation[];
	direction: string;
	rangeStart: number;
	visibleDurationMs: number;
	videoDurationMs: number;
	valueToPixels: (value: number) => number;
	// Whether the lane currently accepts adds (e.g. captions only when shown).
	enabled: boolean;
	// Suppress the ghost while a drag/resize is in progress.
	isDragging: boolean;
	onAddAtMs?: (startMs: number) => void;
	canPlaceAtMs?: (startMs: number) => boolean;
	// When set, the ghost previews the exact span an add would produce (clamped to
	// neighbors/end) instead of a fixed-length ghost. Returns null when no add fits.
	resolveGhostSpanMs?: SpanResolver;
}

/** The handlers a ghost lane's row listens with. */
export interface GhostLaneRowHandlers {
	onMouseEnter: MouseEventHandler<HTMLDivElement>;
	onMouseMove: MouseEventHandler<HTMLDivElement>;
	onMouseLeave: MouseEventHandler<HTMLDivElement>;
	onMouseDown: MouseEventHandler<HTMLDivElement>;
	onClick: MouseEventHandler<HTMLDivElement>;
}

/** What a lane row needs to draw its add ghost; memoized, so it changes only with the ghost. */
export interface GhostLane {
	canShowGhost: boolean;
	ghostStartMs: number | null;
	ghostWidthPx: number;
	rowHandlers: GhostLaneRowHandlers;
}

/**
 * Whether a click at the ghost would add a block: with a resolver, when it found a span;
 * otherwise when the lane adds and the spot is free.
 */
function canAddGhostAt(
	startMs: number,
	hasResolver: boolean,
	resolvedSpan: { start: number; end: number } | null,
	onAddAtMs: GhostLaneParams["onAddAtMs"],
	canPlaceAtMs: GhostLaneParams["canPlaceAtMs"],
) {
	if (hasResolver) return resolvedSpan !== null;
	if (!onAddAtMs) return false;
	return canPlaceAtMs?.(startMs) ?? true;
}

/**
 * Where the ghost starts and ends. With a resolver it previews the exact span the add would
 * create (clamped to the next item / end of timeline); otherwise it is a fixed-length ghost.
 * A resolved span only exists while the pointer is over the lane.
 */
function getGhostSpan(
	hoverMs: number | null,
	videoDurationMs: number,
	ghostDurationMs: number,
	resolveGhostSpanMs: SpanResolver | undefined,
) {
	const clampedHoverMs =
		hoverMs === null ? null : Math.max(0, Math.min(hoverMs, videoDurationMs));
	const resolvedSpan =
		resolveGhostSpanMs && clampedHoverMs !== null ? resolveGhostSpanMs(clampedHoverMs) : null;
	if (resolvedSpan) {
		return { resolvedSpan, startMs: resolvedSpan.start, endMs: resolvedSpan.end };
	}
	if (clampedHoverMs === null) return { resolvedSpan, startMs: null, endMs: null };
	return {
		resolvedSpan,
		startMs: clampedHoverMs,
		endMs: Math.max(
			clampedHoverMs,
			Math.min(videoDurationMs, clampedHoverMs + ghostDurationMs),
		),
	};
}

function getGhostWidthPx(
	startMs: number | null,
	endMs: number | null,
	rangeStart: number,
	valueToPixels: (value: number) => number,
) {
	const startOffsetPx = startMs === null ? 0 : valueToPixels(Math.max(0, startMs - rangeStart));
	const endOffsetPx = endMs === null ? 0 : valueToPixels(Math.max(0, endMs - rangeStart));
	return Math.max(MIN_GHOST_WIDTH_PX, endOffsetPx - startOffsetPx);
}

/**
 * Hover + click-to-add behaviour for one timeline lane. Tracks the pointer over the row and
 * derives the translucent "add" ghost. The lane kind sets the ghost's length; the params
 * set whether and where the lane adds.
 */
export function useGhostLane(
	kind: GhostLaneKind,
	{
		clipPresentation,
		direction,
		rangeStart,
		visibleDurationMs,
		videoDurationMs,
		valueToPixels,
		enabled,
		isDragging,
		onAddAtMs,
		canPlaceAtMs,
		resolveGhostSpanMs,
	}: GhostLaneParams,
) {
	const [isHovered, setIsHovered] = useState(false);
	const [hoverMs, setHoverMs] = useState<number | null>(null);

	const trackPointer = useCallback(
		(event: MouseEvent<HTMLDivElement>) => {
			setIsHovered(true);
			const rect = event.currentTarget.getBoundingClientRect();
			if (rect.width <= 0) return;
			const position =
				direction === "rtl"
					? Math.max(0, Math.min(rect.right - event.clientX, rect.width))
					: Math.max(0, Math.min(event.clientX - rect.left, rect.width));
			const nextMs = rangeStart + (position / rect.width) * visibleDurationMs;
			setHoverMs(
				getTimeAtClipSeam(
					Math.max(0, Math.min(nextMs, videoDurationMs)),
					clipPresentation ?? [],
				),
			);
		},
		[direction, rangeStart, videoDurationMs, visibleDurationMs, clipPresentation],
	);

	const reset = useCallback(() => {
		setIsHovered(false);
		setHoverMs(null);
	}, []);

	const onMouseDown = useCallback((event: MouseEvent<HTMLDivElement>) => {
		event.stopPropagation();
	}, []);

	const onClick = useCallback(
		(event: MouseEvent<HTMLDivElement>) => {
			event.stopPropagation();
			// Respect the lane's enabled flag so a hidden ghost can't still add on click.
			if (!enabled || isDragging || !onAddAtMs || event.button !== 0) return;
			if ((event.target as HTMLElement).closest("[data-timeline-item]")) return;
			const rect = event.currentTarget.getBoundingClientRect();
			if (rect.width <= 0) return;
			const x = direction === "rtl" ? rect.right - event.clientX : event.clientX - rect.left;
			const startMs = getTimeAtClipSeam(
				Math.max(
					0,
					Math.min(rangeStart + (x / rect.width) * visibleDurationMs, videoDurationMs),
				),
				clipPresentation ?? [],
			);
			if (canPlaceAtMs && !canPlaceAtMs(startMs)) return;
			onAddAtMs(startMs);
		},
		[
			clipPresentation,
			enabled,
			isDragging,
			direction,
			rangeStart,
			visibleDurationMs,
			canPlaceAtMs,
			onAddAtMs,
			videoDurationMs,
		],
	);

	const ghostDurationMs = Math.min(GHOST_DURATION_MS[kind], videoDurationMs);
	const ghost = getGhostSpan(hoverMs, videoDurationMs, ghostDurationMs, resolveGhostSpanMs);
	const ghostStartMs = ghost.startMs;
	const ghostWidthPx = getGhostWidthPx(ghost.startMs, ghost.endMs, rangeStart, valueToPixels);
	const canShowGhost =
		!isDragging &&
		enabled &&
		isHovered &&
		ghostStartMs !== null &&
		canAddGhostAt(
			ghostStartMs,
			Boolean(resolveGhostSpanMs),
			ghost.resolvedSpan,
			onAddAtMs,
			canPlaceAtMs,
		);

	const rowHandlers = useMemo<GhostLaneRowHandlers>(
		() => ({
			onMouseEnter: trackPointer,
			onMouseMove: trackPointer,
			onMouseLeave: reset,
			onMouseDown,
			onClick,
		}),
		[onClick, onMouseDown, reset, trackPointer],
	);
	const lane = useMemo<GhostLane>(
		() => ({ canShowGhost, ghostStartMs, ghostWidthPx, rowHandlers }),
		[canShowGhost, ghostStartMs, ghostWidthPx, rowHandlers],
	);
	return { lane, reset };
}
