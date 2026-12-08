import { cn } from "@/lib/utils";
import blockStyles from "../ItemGlass.module.css";
import type { ItemVariant } from "./itemLabels";

const MIN_ITEM_PX = 6;
const CUT_FADE_PX = 24;

type CutEdgeStyle = ReturnType<typeof getCutEdgeStyle>;

/** Square, borderless and faded sides for a block that runs past the visible range. */
export function getCutEdgeStyle(cutStart: boolean, cutEnd: boolean, rtl: boolean) {
	if (!cutStart && !cutEnd) return { edges: undefined, fade: undefined };
	const edges: React.CSSProperties = {};
	if (cutStart) {
		edges.borderStartStartRadius = 0;
		edges.borderEndStartRadius = 0;
		edges.borderInlineStartColor = "transparent";
	}
	if (cutEnd) {
		edges.borderStartEndRadius = 0;
		edges.borderEndEndRadius = 0;
		edges.borderInlineEndColor = "transparent";
	}
	const faded = "rgb(0 0 0 / 0.3)";
	const mask = `linear-gradient(to ${rtl ? "left" : "right"}, ${cutStart ? faded : "#000"} 0, #000 ${CUT_FADE_PX}px, #000 calc(100% - ${CUT_FADE_PX}px), ${cutEnd ? faded : "#000"} 100%)`;
	const fade: React.CSSProperties = { maskImage: mask, WebkitMaskImage: mask };
	return { edges, fade };
}

/** The outer element of a block still loading: a skeleton bar centred in the row. */
export function getLoadingItemStyle(itemStyle: React.CSSProperties): React.CSSProperties {
	return {
		...itemStyle,
		height: "100%",
		display: "flex",
		alignItems: "center",
	};
}

/** The outer element dnd-timeline positions; a clip's grips overflow it. */
export function getItemStyle(itemStyle: React.CSSProperties, isClip: boolean) {
	return {
		...itemStyle,
		minWidth: MIN_ITEM_PX,
		height: "100%",
		overflow: isClip ? "visible" : "hidden",
		pointerEvents: "auto" as const,
	};
}

/** The element dnd-timeline keeps inside the visible range. */
export function getItemContentStyle(
	itemContentStyle: React.CSSProperties,
	isClip: boolean,
): React.CSSProperties {
	return {
		...itemContentStyle,
		overflow: isClip ? "visible" : "hidden",
		minWidth: MIN_ITEM_PX,
		height: "100%",
		display: "flex",
		alignItems: "center",
	};
}

export function getBlockClassName(variant: ItemVariant, isSelected: boolean, embedded: boolean) {
	const isClip = variant === "clip";
	return cn(
		blockStyles.block,
		blockStyles[variant] ?? blockStyles.annotation,
		"timeline-block relative flex w-full items-center",
		isSelected && blockStyles.selected,
		embedded && blockStyles.embedded,
		isClip ? "overflow-visible" : "overflow-hidden",
	);
}

export function getBlockStyle(
	embedded: boolean,
	isClip: boolean,
	cutStyle: CutEdgeStyle,
): React.CSSProperties {
	return {
		height: "85%",
		minHeight: embedded ? 18 : 22,
		minWidth: MIN_ITEM_PX,
		containerType: "size",
		...cutStyle.edges,
		// A mask would also hide the clip's grips, which sit outside the block.
		...(isClip ? undefined : cutStyle.fade),
	};
}
