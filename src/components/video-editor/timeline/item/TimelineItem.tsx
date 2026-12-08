import type { Span } from "dnd-timeline";
import { useMemo } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/contexts/I18nContext";
import type { AudioPeaksData } from "@/lib/scene/model/audioTypes";
import { formatClipSpeedLabel } from "../../clips/clipSpeedChange";
import type { ClipPresentation } from "../core/clipPresentation";
import { formatTimeRange } from "../core/time";
import { AudioLayers, ClipFilmstripLayer, ResizeGrip } from "./ItemBlockLayers";
import { ItemLabel } from "./ItemLabel";
import {
	getBlockClassName,
	getBlockStyle,
	getCutEdgeStyle,
	getItemContentStyle,
	getItemStyle,
	getLoadingItemStyle,
} from "./itemBlockStyle";
import { getClipAriaLabel, getZoomModeLabels, type ItemVariant } from "./itemLabels";
import { getVisibleKeyframeMarkers, KeyframeDiamonds } from "./KeyframeDiamonds";
import { useItemDnd } from "./useItemDnd";
import { ZoomEnvelopeLayer } from "./ZoomEnvelopeLayer";

interface ItemProps {
	clipPresentation?: ClipPresentation[];
	sharedLeftGrip?: boolean;
	sharedRightGrip?: boolean;
	displaySpan?: Span;
	embedded?: boolean;
	videoPath?: string | null;
	sourceSpan?: Span;
	id: string;
	span: Span;
	rowId: string;
	disabled?: boolean;
	children: React.ReactNode;
	isSelected?: boolean;
	onSelect?: () => void;
	onDoubleClick?: () => void;
	onSelectId?: (id: string) => void;
	zoomDepth?: number;
	zoomScale?: number;
	zoomInDurationMs?: number;
	zoomOutDurationMs?: number;
	zoomMode?: "auto" | "manual";
	speedValue?: number;
	waveformPeaks?: AudioPeaksData | null;
	waveformSegmentSpan?: Span;
	waveformGain?: number;
	waveformNormalize?: boolean;
	muted?: boolean;
	variant?: ItemVariant;
	isLoading?: boolean;
	loadingLabel?: string;
	/** Keyframes drawn as diamonds on the block, in ms from the item start. */
	keyframeOffsetsMs?: number[];
	/** A keyframe was clicked; `timeMs` is its timeline time. */
	onKeyframeClick?: (id: string, timeMs: number) => void;
}

export default function Item(props: ItemProps) {
	const {
		id,
		embedded = false,
		videoPath,
		sourceSpan,
		span,
		isSelected = false,
		onSelect,
		onDoubleClick,
		onSelectId,
		zoomDepth = 1,
		zoomMode = "auto",
		speedValue,
		variant = "zoom",
		keyframeOffsetsMs,
		onKeyframeClick,
		children,
	} = props;
	const { t } = useI18n();
	const {
		timeline,
		clipPresentation,
		displaySpan,
		attachRef,
		attributes,
		listeners,
		itemStyle,
		itemContentStyle,
	} = useItemDnd(props);
	const timeLabel = useMemo(() => formatTimeRange(span.start, span.end), [span.start, span.end]);
	const { zoomModeLabel, zoomModeShortLabel } = getZoomModeLabels(t, zoomMode);

	if (props.isLoading) {
		return (
			<div
				ref={attachRef}
				style={getLoadingItemStyle(itemStyle)}
				{...listeners}
				{...attributes}
				data-timeline-item="true"
				data-variant={variant}
				data-start-ms={span.start}
				data-end-ms={span.end}
				onMouseDownCapture={(event) => event.stopPropagation()}
				onClickCapture={(event) => event.stopPropagation()}
			>
				<Skeleton
					animationType="shimmer"
					aria-label={props.loadingLabel || "Loading..."}
					className="w-full"
					style={{ height: "85%", minHeight: 22 }}
				/>
			</div>
		);
	}

	const isClip = variant === "clip";
	const clipSpeedLabel = isClip ? formatClipSpeedLabel(speedValue ?? 1) : null;

	// dnd-timeline keeps a block's content inside the visible range. A side that runs past
	// it is a cut, not the item's end: it is drawn square and faded, without a trim grip.
	const cutStart = displaySpan.start < timeline.range.start;
	const cutEnd = displaySpan.end > timeline.range.end;
	const cutStyle = getCutEdgeStyle(cutStart, cutEnd, timeline.direction === "rtl");
	const keyframeMarkers = getVisibleKeyframeMarkers(
		keyframeOffsetsMs,
		span,
		clipPresentation,
		displaySpan,
		timeline,
	);
	const handleSelect = () => {
		onSelect?.();
		onSelectId?.(id);
	};
	const handleKeyframeClick = (offsetMs: number) => onKeyframeClick?.(id, span.start + offsetMs);

	return (
		<div
			ref={attachRef}
			style={getItemStyle(itemStyle, isClip)}
			{...listeners}
			{...attributes}
			data-timeline-item="true"
			data-timeline-item-id={id}
			data-variant={variant}
			data-start-ms={span.start}
			data-end-ms={span.end}
			aria-label={isClip ? getClipAriaLabel(clipSpeedLabel, timeLabel) : undefined}
			onPointerDownCapture={handleSelect}
			onDoubleClick={(event) => {
				if (!onDoubleClick) return;
				event.stopPropagation();
				onDoubleClick();
			}}
			className="group h-full"
		>
			<div className="h-full" style={getItemContentStyle(itemContentStyle, isClip)}>
				<div
					className={getBlockClassName(variant, isSelected, embedded)}
					// Clicks on the block stay with it: the timeline container ignores them.
					data-timeline-block
					data-cut-start={cutStart || undefined}
					data-cut-end={cutEnd || undefined}
					style={getBlockStyle(embedded, isClip, cutStyle)}
				>
					{variant === "zoom" && (
						<ZoomEnvelopeLayer
							durationMs={span.end - span.start}
							displaySpan={displaySpan}
							range={timeline.range}
							rtl={timeline.direction === "rtl"}
							zoomInDurationMs={props.zoomInDurationMs}
							zoomOutDurationMs={props.zoomOutDurationMs}
						/>
					)}
					{isClip && (
						<ClipFilmstripLayer
							fade={cutStyle.fade}
							videoPath={videoPath}
							span={span}
							sourceSpan={sourceSpan}
							isSelected={isSelected}
						/>
					)}
					<ResizeGrip
						side="left"
						isClip={isClip}
						shared={props.sharedLeftGrip}
						cut={cutStart}
					/>
					<ResizeGrip
						side="right"
						isClip={isClip}
						shared={props.sharedRightGrip}
						cut={cutEnd}
					/>
					{variant === "audio" && (
						<AudioLayers
							peaks={props.waveformPeaks}
							segmentSpan={props.waveformSegmentSpan ?? span}
							displaySpan={displaySpan}
							gain={props.waveformGain}
							normalize={props.waveformNormalize}
							muted={props.muted}
						/>
					)}
					<KeyframeDiamonds markers={keyframeMarkers} onClick={handleKeyframeClick} />
					{/* Normal-speed clips show only the filmstrip and resize handles. */}
					{(!isClip || clipSpeedLabel) && (
						<ItemLabel
							variant={variant}
							embedded={embedded}
							clipSpeedLabel={clipSpeedLabel}
							zoomDepth={zoomDepth}
							zoomScale={props.zoomScale}
							zoomModeLabel={zoomModeLabel}
							zoomModeShortLabel={zoomModeShortLabel}
							timeLabel={timeLabel}
						>
							{children}
						</ItemLabel>
					)}
				</div>
			</div>
		</div>
	);
}
