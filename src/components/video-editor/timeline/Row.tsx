import type { RowDefinition } from "dnd-timeline";
import { useRow } from "dnd-timeline";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
	CAPTION_LANE_HEIGHT_PX,
	CAPTION_LANE_TOP_PX,
	TIMELINE_CLIP_ROW_HEIGHT_PX,
	TIMELINE_ROW_MIN_HEIGHT_PX,
	TIMELINE_TRACK_HEADER_WIDTH_PX,
} from "./timelineLayout";

interface RowProps extends RowDefinition {
	embedded?: boolean;
	caption?: boolean;
	compact?: boolean;
	filmstrip?: boolean;
	children: ReactNode;
	/** Track header shown in the left column; overlay rows leave the column empty. */
	header?: ReactNode;
	hint?: string;
	isEmpty?: boolean;
	onMouseEnter?: React.MouseEventHandler<HTMLDivElement>;
	onMouseMove?: React.MouseEventHandler<HTMLDivElement>;
	onMouseLeave?: React.MouseEventHandler<HTMLDivElement>;
	onMouseDown?: React.MouseEventHandler<HTMLDivElement>;
	onClick?: React.MouseEventHandler<HTMLDivElement>;
}

/** An overlay lane is caption height; other rows are clip height or the compact minimum. */
function getRowHeightPx(overlayLane: boolean, fullHeight: boolean) {
	if (overlayLane) return CAPTION_LANE_HEIGHT_PX;
	return fullHeight ? TIMELINE_CLIP_ROW_HEIGHT_PX : TIMELINE_ROW_MIN_HEIGHT_PX;
}

export default function Row({
	id,
	embedded = false,
	caption = false,
	compact = true,
	filmstrip = false,
	children,
	header,
	hint,
	isEmpty,
	onMouseEnter,
	onMouseMove,
	onMouseLeave,
	onMouseDown,
	onClick,
}: RowProps) {
	const { setNodeRef, setSidebarRef, rowWrapperStyle, rowStyle, rowSidebarStyle } = useRow({
		id,
	});

	return (
		<div
			className="relative"
			style={{
				...rowWrapperStyle,
				...(embedded || caption
					? {
							position: "absolute" as const,
							insetInline: 0,
							...(caption ? { top: CAPTION_LANE_TOP_PX } : { bottom: 7 }),
							zIndex: 15,
							pointerEvents: "none" as const,
						}
					: {}),
				marginBottom: 2,
				flexGrow: 0,
				flexShrink: 0,
				height: getRowHeightPx(embedded || caption, filmstrip || !compact),
				flexBasis: getRowHeightPx(caption, filmstrip || !compact),
			}}
		>
			{/* dnd-timeline measures this column (without padding) and offsets every lane by it. */}
			<div
				ref={setSidebarRef}
				data-timeline-track-header={header ? id : undefined}
				style={{
					...rowSidebarStyle,
					position: "relative",
					width: TIMELINE_TRACK_HEADER_WIDTH_PX,
					flexShrink: 0,
					alignSelf: "stretch",
					// Overlay rows ignore the pointer except for their items and their header.
					pointerEvents: header ? "auto" : undefined,
				}}
			>
				{header}
			</div>
			{/* Empty-lane hint: meta text a block's label distance into the lane. */}
			{isEmpty && hint && (
				<div
					className="pointer-events-none absolute inset-y-0 end-0 z-10 flex min-w-0 select-none items-center ps-3"
					style={{ insetInlineStart: TIMELINE_TRACK_HEADER_WIDTH_PX }}
				>
					<span className="truncate text-2xs text-muted">{hint}</span>
				</div>
			)}
			<div
				ref={setNodeRef}
				data-timeline-row={id}
				className={cn(
					"relative min-w-0 self-stretch",
					// A quiet lane tint gives the track area its rows; overlay lanes stay clear.
					!(embedded || caption) &&
						"rounded-md bg-foreground/[0.03] dark:bg-foreground/[0.04]",
				)}
				style={rowStyle}
				onMouseEnter={onMouseEnter}
				onMouseMove={onMouseMove}
				onMouseLeave={onMouseLeave}
				onMouseDown={onMouseDown}
				onClick={onClick}
			>
				{children}
			</div>
		</div>
	);
}
