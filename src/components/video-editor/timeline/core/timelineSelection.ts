/** The kinds of timeline blocks that can be selected. */
export type TimelineSelectionKind = "zoom" | "clip" | "annotation" | "audio" | "caption";

/** The selected timeline block, or null when nothing is selected. */
export type TimelineSelection = { kind: TimelineSelectionKind; id: string } | null;

/** Select callbacks per block kind; each takes the block id, or null to deselect. */
export type TimelineSelectHandlers = Partial<
	Record<TimelineSelectionKind, (id: string | null) => void>
>;

/** Selects a block of one kind, or deselects that kind when `id` is null. */
export type SelectTimelineItem = (kind: TimelineSelectionKind, id: string | null) => void;

/**
 * The selection after selecting `id` of `kind`. Only one block is ever selected, so
 * selecting replaces any other kind; null deselects `kind` and leaves another kind alone.
 */
export function selectTimelineItem(
	current: TimelineSelection,
	kind: TimelineSelectionKind,
	id: string | null,
): TimelineSelection {
	if (!id) return current?.kind === kind ? null : current;
	return current?.kind === kind && current.id === id ? current : { kind, id };
}

/** The selection, cleared when its block is of `kind` and `isGone` reports it removed. */
export function dropTimelineSelection(
	current: TimelineSelection,
	kind: TimelineSelectionKind,
	isGone: (id: string) => boolean,
): TimelineSelection {
	return current?.kind === kind && isGone(current.id) ? null : current;
}

/** The selected block's id when it is of `kind`, else null. */
export function selectedIdOf(selection: TimelineSelection, kind: TimelineSelectionKind) {
	return selection?.kind === kind ? selection.id : null;
}

export function isTimelineItemSelected(
	selection: TimelineSelection,
	kind: TimelineSelectionKind,
	id: string,
) {
	return selection !== null && selection.kind === kind && selection.id === id;
}
