import { type RefObject, useEffect, useMemo } from "react";
import type { TimelineSelection } from "../core/timelineSelection";
import type { TimelineRenderItem } from "../core/timelineTypes";

/**
 * Scrolls the lanes vertically just enough to show the lane holding `rowId`, with its
 * track header (the row's parent holds both).
 */
function scrollLaneIntoView(container: HTMLElement, rowId: string) {
	const lane = Array.from(container.querySelectorAll<HTMLElement>("[data-timeline-row]")).find(
		(element) => element.dataset.timelineRow === rowId,
	)?.parentElement;
	if (!lane) return;
	const view = container.getBoundingClientRect();
	const rect = lane.getBoundingClientRect();
	if (rect.top < view.top) {
		container.scrollTop -= view.top - rect.top;
	} else if (rect.bottom > view.bottom) {
		container.scrollTop += Math.min(rect.bottom - view.bottom, rect.top - view.top);
	}
}

interface SelectedLaneScrollParams {
	containerRef: RefObject<HTMLDivElement | null>;
	timelineItems: TimelineRenderItem[];
	selection: TimelineSelection;
}

/**
 * Keeps the selected zoom, annotation or audio item's lane in view, e.g. a layer just added
 * below the visible lanes.
 */
export function useSelectedLaneScroll({
	containerRef,
	timelineItems,
	selection,
}: SelectedLaneScrollParams) {
	const selectedLaneId = useMemo(() => {
		if (!selection || selection.kind === "clip" || selection.kind === "caption") return null;
		return timelineItems.find((item) => item.id === selection.id)?.rowId ?? null;
	}, [selection, timelineItems]);
	useEffect(() => {
		const container = containerRef.current;
		if (selectedLaneId && container) scrollLaneIntoView(container, selectedLaneId);
	}, [containerRef, selectedLaneId]);
}
