import type { Span, TimelineBag } from "dnd-timeline";
import { useRef } from "react";
import { useI18n } from "@/contexts/I18nContext";
import { formatMaskKeyframeTime } from "@/lib/scene/frame/annotationMask";
import type { ClipPresentation } from "../core/clipPresentation";
import { getKeyframeMarkers, type KeyframeMarker } from "../core/keyframeMarkers";
import blockStyles from "../ItemGlass.module.css";

/** Same as the drag and resize threshold: a marker press that moved farther was a drag. */
const KEYFRAME_CLICK_SLOP_PX = 4;

/** The keyframes of an item that fall on the visible part of its block. */
export function getVisibleKeyframeMarkers(
	keyframeOffsetsMs: number[] | undefined,
	span: Span,
	clipPresentation: ClipPresentation[] | undefined,
	displaySpan: Span,
	timeline: TimelineBag,
): KeyframeMarker[] {
	if (!keyframeOffsetsMs?.length) return [];
	return getKeyframeMarkers(
		keyframeOffsetsMs,
		span,
		clipPresentation ?? [],
		{
			start: Math.max(displaySpan.start, timeline.range.start),
			end: Math.min(displaySpan.end, timeline.range.end),
		},
		timeline.valueToPixels,
	);
}

/**
 * Keyframe diamonds. A press still drags or resizes the block (the pointer events go on to
 * it); a click without movement jumps to the keyframe.
 */
export function KeyframeDiamonds({
	markers,
	onClick,
}: {
	markers: KeyframeMarker[];
	onClick: (offsetMs: number) => void;
}) {
	const { t } = useI18n();
	const pressXRef = useRef<number | null>(null);
	return markers.map((marker) => (
		<button
			key={marker.offsetMs}
			type="button"
			tabIndex={-1}
			aria-label={t("editor.annotationMasks.keyframeAt", "Keyframe at {{time}}", {
				time: formatMaskKeyframeTime(marker.offsetMs),
			})}
			data-keyframe-offset-ms={marker.offsetMs}
			className={blockStyles.keyframe}
			style={{
				insetInlineStart: `clamp(6px, ${marker.offsetPx}px, calc(100% - 6px))`,
			}}
			onPointerDown={(event) => {
				pressXRef.current = event.clientX;
			}}
			onClick={(event) => {
				event.stopPropagation();
				const pressX = pressXRef.current;
				pressXRef.current = null;
				if (pressX !== null && Math.abs(event.clientX - pressX) > KEYFRAME_CLICK_SLOP_PX)
					return;
				onClick(marker.offsetMs);
			}}
		/>
	));
}
