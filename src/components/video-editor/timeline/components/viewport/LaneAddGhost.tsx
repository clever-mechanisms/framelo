import type { Span } from "dnd-timeline";
import { useTimelineContext } from "dnd-timeline";
import { Plus } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import {
	type ClipPresentation,
	getEmbeddedCaptionSpan,
	getRegionDisplaySpan,
} from "../../core/clipPresentation";
import blockStyles from "../../ItemGlass.module.css";
import type { GhostLane, GhostLaneKind } from "./useGhostLane";

/** How each lane draws its ghost: where it sits over the clips, and its block style. */
const GHOST_BLOCKS: Record<
	GhostLaneKind,
	{
		getDisplaySpan: (span: Span, clips: ClipPresentation[]) => Span | null;
		className: string;
		blockClassName: string;
	}
> = {
	zoom: {
		getDisplaySpan: getRegionDisplaySpan,
		className: "absolute top-1/2 -translate-y-1/2 h-[85%] min-h-[22px]",
		blockClassName: cn(blockStyles.block, blockStyles.zoom),
	},
	// Captions sit in the lower strip of the video clips.
	caption: {
		getDisplaySpan: getEmbeddedCaptionSpan,
		className: "absolute top-1/2 -translate-y-1/2 h-[85%] min-h-[18px]",
		blockClassName: cn(blockStyles.block, blockStyles.caption, blockStyles.embedded),
	},
};

/** The translucent block with a + that shows where a click in the lane adds one. */
function LaneAddGhost({
	direction,
	offsetPx,
	widthPx,
	className,
	blockClassName,
}: {
	direction: string;
	offsetPx: number;
	widthPx: number;
	className: string;
	blockClassName: string;
}) {
	const placement =
		direction === "rtl"
			? { right: `${offsetPx}px`, width: `${widthPx}px` }
			: { left: `${offsetPx}px`, width: `${widthPx}px` };
	return (
		<div
			data-testid="timeline-add-preview"
			className="absolute inset-0 z-[3] pointer-events-none"
		>
			<div className={className} style={placement}>
				<div
					className={cn(
						blockClassName,
						"relative flex size-full cursor-default items-center justify-center overflow-hidden opacity-80",
					)}
				>
					<div className="relative z-10 inline-flex size-4 items-center justify-center rounded-full border border-current/40 bg-current/10">
						<Plus className="size-2.5" />
					</div>
				</div>
			</div>
		</div>
	);
}

/** A lane's add ghost, drawn where the hovered spot shows over the clips. */
export function GhostLaneBlock({
	kind,
	ghost,
	clipPresentation,
	direction,
}: {
	kind: GhostLaneKind;
	ghost: GhostLane;
	clipPresentation: ClipPresentation[];
	direction: string;
}) {
	const {
		pixelsToValue,
		valueToPixels,
		range: { start: rangeStart },
	} = useTimelineContext();
	if (!ghost.canShowGhost || ghost.ghostStartMs === null) return null;
	const block = GHOST_BLOCKS[kind];
	const span = block.getDisplaySpan(
		{ start: ghost.ghostStartMs, end: ghost.ghostStartMs + pixelsToValue(ghost.ghostWidthPx) },
		clipPresentation,
	);
	if (!span) return null;
	return (
		<LaneAddGhost
			direction={direction}
			offsetPx={valueToPixels(span.start - rangeStart)}
			widthPx={valueToPixels(span.end - span.start)}
			className={block.className}
			blockClassName={block.blockClassName}
		/>
	);
}
