import type { CSSProperties } from "react";
import type { SnapGuide } from "./annotationSnapping";

/** One corner resize handle: a white dot with an accent ring while selected, invisible otherwise. */
function resizeHandleStyle(
	isSelected: boolean,
	corner: { left?: string; right?: string; top?: string; bottom?: string },
	cursor: CSSProperties["cursor"],
): CSSProperties {
	return {
		width: "12px",
		height: "12px",
		backgroundColor: isSelected ? "white" : "transparent",
		border: isSelected ? "2px solid var(--accent)" : "none",
		borderRadius: "50%",
		...corner,
		cursor,
	};
}

export function resizeHandleStyles(isSelected: boolean) {
	return {
		topLeft: resizeHandleStyle(isSelected, { left: "-6px", top: "-6px" }, "nwse-resize"),
		topRight: resizeHandleStyle(isSelected, { right: "-6px", top: "-6px" }, "nesw-resize"),
		bottomLeft: resizeHandleStyle(isSelected, { left: "-6px", bottom: "-6px" }, "nesw-resize"),
		bottomRight: resizeHandleStyle(
			isSelected,
			{ right: "-6px", bottom: "-6px" },
			"nwse-resize",
		),
	};
}

/** The annotation box: selection outline and tint, z-order, and the drawn snap correction. */
export function annotationBoxStyle({
	isSelected,
	isSelectedBoost,
	zIndex,
	isInteracting,
	snapOffset,
}: {
	isSelected: boolean;
	isSelectedBoost?: boolean;
	zIndex: number;
	isInteracting: boolean;
	snapOffset: { dx: number; dy: number };
}): CSSProperties {
	const hasSnapOffset = snapOffset.dx !== 0 || snapOffset.dy !== 0;
	return {
		zIndex: isSelectedBoost ? zIndex + 1000 : zIndex, // Boost selected annotation to ensure it's on top
		pointerEvents: "auto",
		// No easing while dragging/resizing: the snap must land instantly, and
		// react-rnd measures the box mid-gesture (a running transform
		// transition skews the positions it reports).
		transition: isInteracting ? "none" : undefined,
		translate: hasSnapOffset ? `${snapOffset.dx}px ${snapOffset.dy}px` : undefined,
		border: isSelected
			? "2px solid color-mix(in oklab, var(--accent) 80%, transparent)"
			: "none",
		backgroundColor: isSelected
			? "color-mix(in oklab, var(--accent) 10%, transparent)"
			: "transparent",
		boxShadow: isSelected
			? "0 0 0 1px color-mix(in oklab, var(--accent) 35%, transparent)"
			: "none",
	};
}

/** A snap guide line, `thickness` px across, drawn above the annotation boxes. */
export function snapGuideStyle(guide: SnapGuide, thickness: number, zIndex: number): CSSProperties {
	return {
		pointerEvents: "none",
		zIndex: zIndex + 2000,
		...(guide.axis === "v"
			? {
					left: guide.pos - thickness / 2,
					top: guide.start,
					width: thickness,
					height: guide.end - guide.start,
				}
			: {
					top: guide.pos - thickness / 2,
					left: guide.start,
					height: thickness,
					width: guide.end - guide.start,
				}),
	};
}
