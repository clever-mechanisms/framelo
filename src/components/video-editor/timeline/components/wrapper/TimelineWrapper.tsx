import { KeyboardSensor, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import type {
	DragEndEvent,
	DragMoveEvent,
	DragStartEvent,
	Range,
	ResizeEndEvent,
	ResizeMoveEvent,
	Span,
} from "dnd-timeline";
import { TimelineContext } from "dnd-timeline";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { useCallback, useRef } from "react";
import { TimelinePresentation } from "../../core/TimelinePresentation";
import { formatTimeRange } from "../../core/time";
import type { ClipSequenceSpan, TimelineRegionSpan } from "../../core/timelineTypes";
import { clampRange, resolveDragEnd, resolveResizeEnd } from "../../dnd/engine";

interface TimelineWrapperProps {
	children: ReactNode;
	range: Range;
	videoDuration: number;
	hasOverlap: (newSpan: Span, excludeId?: string, rowId?: string) => boolean;
	onRangeChange: Dispatch<SetStateAction<Range>>;
	minItemDurationMs: number;
	minVisibleRangeMs: number;
	gridSizeMs?: number;
	onItemSpanChange: (id: string, span: ClipSequenceSpan, rowId?: string) => void;
	resolveTargetRowId?: (id: string, proposedRowId: string) => string;
	allRegionSpans?: TimelineRegionSpan[];
	onLiveSpanPreviewChange?: (id: string, span: Span | null) => void;
	onDraggingChange?: (dragging: boolean) => void;
}

export default function TimelineWrapper({
	children,
	range,
	videoDuration,
	hasOverlap,
	onRangeChange,
	minItemDurationMs,
	minVisibleRangeMs,
	gridSizeMs: _gridSizeMs,
	onItemSpanChange,
	resolveTargetRowId,
	allRegionSpans = [],
	onLiveSpanPreviewChange,
	onDraggingChange,
}: TimelineWrapperProps) {
	// Treat small pointer jitter as a selection, never as a persisted timeline edit.
	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
		useSensor(KeyboardSensor),
	);
	const totalMs = Math.max(0, Math.round(videoDuration * 1000));

	const onResizeEnd = useCallback(
		(event: ResizeEndEvent) => {
			if (Math.abs(event.delta.x) <= 4) return;
			const updatedSpan = event.active.data.current.getSpanFromResizeEvent?.(event);
			if (!updatedSpan) return;

			const activeItemId = event.active.id as string;
			const resolvedSpan = resolveResizeEnd(activeItemId, updatedSpan, {
				totalMs,
				minItemDurationMs,
				allRegionSpans,
				hasOverlap,
			});
			if (!resolvedSpan) return;
			onItemSpanChange(activeItemId, resolvedSpan);
		},
		[allRegionSpans, hasOverlap, minItemDurationMs, onItemSpanChange, totalMs],
	);

	const onDragEnd = useCallback(
		(event: DragEndEvent) => {
			if (Math.hypot(event.delta.x, event.delta.y) <= 4) return;
			const proposedRowId = event.over?.id as string;
			const updatedSpan = event.active.data.current.getSpanFromDragEvent?.(event);
			if (!updatedSpan || !proposedRowId) return;

			const activeItemId = event.active.id as string;
			const resolved = resolveDragEnd(
				activeItemId,
				updatedSpan,
				proposedRowId,
				{
					allRegionSpans,
					totalMs,
					minItemDurationMs,
					hasOverlap,
				},
				resolveTargetRowId,
			);
			if (!resolved) return;
			onItemSpanChange(activeItemId, resolved.span, resolved.rowId);
		},
		[
			allRegionSpans,
			hasOverlap,
			minItemDurationMs,
			onItemSpanChange,
			resolveTargetRowId,
			totalMs,
		],
	);

	// Drag/resize readout (direct DOM updates, no re-renders): the block's new span in the
	// timeline's time format, in the tooltip chip, just above the block under the pointer.
	const tooltipRef = useRef<HTMLDivElement>(null);

	const showTooltip = useCallback(
		(
			span: { start: number; end: number } | null,
			activeId?: string | number,
			screenX?: number,
		) => {
			const el = tooltipRef.current;
			if (!el) return;
			if (!span) {
				el.style.opacity = "0";
				return;
			}
			el.textContent = formatTimeRange(span.start, span.end);
			el.style.opacity = "1";
			const parent = el.parentElement;
			if (!parent) return;
			const bounds = parent.getBoundingClientRect();
			const block =
				activeId === undefined
					? null
					: parent.querySelector(
							`[data-timeline-item-id="${CSS.escape(String(activeId))}"] .timeline-block`,
						);
			const blockRect = block?.getBoundingClientRect();
			if (blockRect) {
				el.style.top = `${Math.max(0, blockRect.top - bounds.top - el.offsetHeight - 6)}px`;
			}
			const anchorX =
				screenX ?? (blockRect ? blockRect.left + blockRect.width / 2 : undefined);
			if (anchorX === undefined) return;
			const x = anchorX - bounds.left - el.offsetWidth / 2;
			el.style.left = `${Math.max(0, Math.min(x, bounds.width - el.offsetWidth))}px`;
		},
		[],
	);

	const resolveDragPreviewSpan = useCallback(
		(event: DragMoveEvent, span: Span): Span | null => {
			const proposedRowId = event.over?.id as string | undefined;
			if (!proposedRowId) return span;

			const activeItemId = event.active.id as string;
			const resolved = resolveDragEnd(
				activeItemId,
				span,
				proposedRowId,
				{
					allRegionSpans,
					totalMs,
					minItemDurationMs,
					hasOverlap,
				},
				resolveTargetRowId,
			);

			return resolved?.span ?? null;
		},
		[allRegionSpans, hasOverlap, minItemDurationMs, resolveTargetRowId, totalMs],
	);

	const onDragStart = useCallback(
		(event: DragStartEvent) => {
			onDraggingChange?.(true);
			const span = event.active.data.current.getSpanFromDragEvent?.(event);
			if (span) showTooltip(span, event.active.id);
		},
		[onDraggingChange, showTooltip],
	);

	const onDragMove = useCallback(
		(event: DragMoveEvent) => {
			const span = event.active.data.current.getSpanFromDragEvent?.(event);
			const previewSpan = span ? resolveDragPreviewSpan(event, span) : null;
			const screenX =
				event.activatorEvent && "clientX" in event.activatorEvent
					? (event.activatorEvent as PointerEvent).clientX + (event.delta?.x ?? 0)
					: undefined;
			if (previewSpan) {
				showTooltip(previewSpan, event.active.id, screenX);
			} else {
				showTooltip(null);
			}
			const moved = Math.hypot(event.delta?.x ?? 0, event.delta?.y ?? 0) > 4;
			if (moved) {
				onLiveSpanPreviewChange?.(event.active.id as string, previewSpan);
			}
		},
		[onLiveSpanPreviewChange, resolveDragPreviewSpan, showTooltip],
	);

	const onResizeMove = useCallback(
		(event: ResizeMoveEvent) => {
			onDraggingChange?.(true);
			const span = event.active.data.current.getSpanFromResizeEvent?.(event);
			const screenX =
				event.activatorEvent && "clientX" in event.activatorEvent
					? (event.activatorEvent as PointerEvent).clientX + (event.delta?.x ?? 0)
					: undefined;
			if (span) showTooltip(span, event.active.id, screenX);
			// dnd-timeline mutates the active item's DOM during resize; React preview
			// renders here can reset that inline width/edge position and make trims stutter.
		},
		[onDraggingChange, showTooltip],
	);

	const hideTooltip = useCallback(() => showTooltip(null), [showTooltip]);

	const onResizeEndWithTooltip = useCallback(
		(event: ResizeEndEvent) => {
			hideTooltip();
			onResizeEnd(event);
			onLiveSpanPreviewChange?.(event.active.id as string, null);
			onDraggingChange?.(false);
		},
		[hideTooltip, onDraggingChange, onLiveSpanPreviewChange, onResizeEnd],
	);

	const onDragEndWithTooltip = useCallback(
		(event: DragEndEvent) => {
			hideTooltip();
			onDragEnd(event);
			onLiveSpanPreviewChange?.(event.active.id as string, null);
			onDraggingChange?.(false);
		},
		[hideTooltip, onDraggingChange, onDragEnd, onLiveSpanPreviewChange],
	);

	// dnd-kit fires onDragCancel (not onDragEnd) when a drag is aborted, e.g. via
	// Escape. Without this the drag-active state and live preview would stick.
	const onDragCancel = useCallback(
		(event: { active: { id: string | number } }) => {
			hideTooltip();
			onLiveSpanPreviewChange?.(String(event.active.id), null);
			onDraggingChange?.(false);
		},
		[hideTooltip, onDraggingChange, onLiveSpanPreviewChange],
	);

	const handleRangeChange = useCallback(
		(updater: (previous: Range) => Range) => {
			onRangeChange((prev) => {
				const normalized =
					totalMs > 0 ? clampRange(prev, { totalMs, minVisibleRangeMs }) : prev;
				const desired = updater(normalized);

				if (totalMs > 0) {
					return clampRange(desired, { totalMs, minVisibleRangeMs });
				}

				return desired;
			});
		},
		[minVisibleRangeMs, onRangeChange, totalMs],
	);

	return (
		<TimelineContext
			sensors={sensors}
			range={range}
			onRangeChanged={handleRangeChange}
			onResizeEnd={onResizeEndWithTooltip}
			onResizeMove={onResizeMove}
			onDragStart={onDragStart}
			onDragMove={onDragMove}
			onDragEnd={onDragEndWithTooltip}
			onDragCancel={onDragCancel}
			autoScroll={{
				enabled: true,
				threshold: { x: 0.08, y: 0.08 },
				acceleration: 3,
				interval: 16,
				layoutShiftCompensation: { x: false, y: false },
			}}
			resizeHandleWidth={28}
		>
			<div className="relative h-full min-h-0">
				<TimelinePresentation
					regions={allRegionSpans}
					totalMs={totalMs}
					minItemDurationMs={minItemDurationMs}
					hasOverlap={hasOverlap}
				>
					{children}
				</TimelinePresentation>
				{/* Span readout shown during drag/resize, in the same chip as a tooltip. */}
				<div
					ref={tooltipRef}
					className="pointer-events-none absolute top-1 z-[60] whitespace-nowrap rounded-lg bg-overlay px-2 py-1.5 text-xs text-foreground tabular-nums opacity-0 shadow-[var(--overlay-shadow)] transition-opacity duration-100"
				/>
			</div>
		</TimelineContext>
	);
}
