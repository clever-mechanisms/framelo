import type { Span } from "dnd-timeline";
import { useTimelineContext } from "dnd-timeline";
import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { getEmbeddedCaptionSpan } from "../../core/clipPresentation";
import { isTimelineItemSelected } from "../../core/timelineSelection";
import type { TimelineRenderItem } from "../../core/timelineTypes";
import { useTimelineAudioPeaks } from "../../hooks/useTimelineAudioPeaks";
import blockStyles from "../../ItemGlass.module.css";
import Item from "../../item/TimelineItem";
import { GhostLaneBlock } from "../viewport/LaneAddGhost";
import type { GhostLane } from "../viewport/useGhostLane";
import type { TrackLane, TrackLaneContext } from "./trackLanes";
import { ZoomActivityTicks } from "./ZoomActivityTicks";

/** What a row's item renderer gets: its lane, what the rows share, and its add ghost. */
export interface TrackItemsProps {
	lane: TrackLane;
	context: TrackLaneContext;
	ghost?: GhostLane;
}

/** Double-clicking a caption puts the cursor in the inspector's caption text. */
function focusCaptionTextEditor() {
	const editor = document.querySelector<HTMLTextAreaElement>("[data-caption-text-editor]");
	editor?.focus();
	editor?.select();
}

export function CaptionLaneItems({ lane, context, ghost }: TrackItemsProps) {
	const {
		valueToPixels,
		range: { start: rangeStart },
	} = useTimelineContext();
	const { clipPresentation, direction, selection, selectHandlers } = context;
	const hasCaptions = lane.items.length > 0;
	return (
		<>
			{clipPresentation.map((clip) => (
				<div
					key={clip.id}
					data-caption-add-target
					className="absolute inset-y-0 pointer-events-auto"
					style={{
						[direction === "rtl" ? "right" : "left"]: valueToPixels(
							clip.displaySpan.start - rangeStart,
						),
						width: valueToPixels(clip.displaySpan.end - clip.displaySpan.start),
					}}
				>
					{/* Shows where captions go until the first one exists. */}
					{!hasCaptions && (
						<div
							aria-hidden="true"
							data-testid="caption-lane-outline"
							className="pointer-events-none absolute inset-x-1 top-1/2 h-[85%] min-h-[18px] -translate-y-1/2 rounded-sm border border-dashed border-white/70 bg-black/25"
						/>
					)}
				</div>
			))}

			{ghost && (
				<GhostLaneBlock
					kind="caption"
					ghost={ghost}
					clipPresentation={clipPresentation}
					direction={direction}
				/>
			)}
			{lane.items.map((item) => {
				const displaySpan = getEmbeddedCaptionSpan(item.span, clipPresentation);
				if (!displaySpan) return null;
				return (
					<Item
						id={item.id}
						key={item.id}
						rowId={item.rowId}
						span={item.span}
						isSelected={isTimelineItemSelected(selection, "caption", item.id)}
						onSelectId={selectHandlers?.caption}
						onDoubleClick={focusCaptionTextEditor}
						variant="caption"
						clipPresentation={clipPresentation}
						embedded
						displaySpan={displaySpan}
					>
						{item.label}
					</Item>
				);
			})}
		</>
	);
}

export function VideoLaneItems({ context }: Pick<TrackItemsProps, "context">) {
	const {
		valueToPixels,
		range: { start: rangeStart },
	} = useTimelineContext();
	const { clipPresentation, direction, selection, selectHandlers, videoPath } = context;
	return (
		<>
			{clipPresentation.map((item) => (
				<Item
					id={item.id}
					key={item.id}
					rowId={item.rowId}
					span={item.span}
					isSelected={isTimelineItemSelected(selection, "clip", item.id)}
					onSelectId={selectHandlers?.clip}
					variant="clip"
					displaySpan={item.displaySpan}
					sharedLeftGrip={clipPresentation.some(
						(other) => other.span.end === item.span.start,
					)}
					sharedRightGrip={clipPresentation.some(
						(other) => other.span.start === item.span.end,
					)}
					videoPath={videoPath}
					sourceSpan={item.sourceSpan ?? item.span}
					speedValue={item.speedValue}
				>
					{item.label}
				</Item>
			))}
			{clipPresentation.map((left) => {
				const right = clipPresentation.find((clip) => clip.span.start === left.span.end);
				if (!right) return null;
				const seam = (left.displaySpan.end + right.displaySpan.start) / 2;
				return (
					<div
						key={`seam-${left.id}`}
						data-testid="clip-seam-grip"
						aria-hidden="true"
						className={cn(blockStyles.grip, blockStyles.clipHandle)}
						style={{
							height: "59.5%",
							pointerEvents: "none",
							[direction === "rtl" ? "right" : "left"]:
								valueToPixels(seam - rangeStart) - 2,
						}}
					/>
				);
			})}
		</>
	);
}

/** Settings a clip uses for a recorded track until the user changes them. */
const DEFAULT_SOURCE_AUDIO_SETTINGS = { volume: 1, normalize: false };

export function SourceAudioLaneItems({ lane, context }: Omit<TrackItemsProps, "ghost">) {
	const track = lane.sourceAudioTrack;
	if (!track) return null;
	const { selection, selectHandlers, liveSpanPreviewById, getSourceAudioTrackSettingsForClip } =
		context;
	return lane.items.map((item) => {
		const settings =
			getSourceAudioTrackSettingsForClip?.(item.id)?.[track.id] ??
			DEFAULT_SOURCE_AUDIO_SETTINGS;
		return (
			<Item
				key={`source-audio-${track.id}-${item.id}`}
				id={`source-audio-${track.id}-${item.id}`}
				rowId={lane.rowId}
				span={liveSpanPreviewById?.[item.id] ?? item.span}
				disabled
				isSelected={isTimelineItemSelected(selection, "clip", item.id)}
				onSelect={() => selectHandlers?.clip?.(item.id)}
				variant="audio"
				waveformPeaks={track.peaks}
				waveformSegmentSpan={item.sourceSpan ?? item.span}
				waveformGain={Math.max(0, Math.min(1, settings.volume))}
				waveformNormalize={Boolean(settings.normalize)}
				muted={item.muted}
			>
				{track.label}
			</Item>
		);
	});
}

export function ZoomLaneItems({ lane, context, ghost }: TrackItemsProps) {
	const { clipPresentation, direction, hiddenIds, selection, selectHandlers } = context;
	return (
		<>
			{context.zoomActivityTicks && (
				<ZoomActivityTicks ticks={context.zoomActivityTicks} clips={clipPresentation} />
			)}
			{ghost && (
				<GhostLaneBlock
					kind="zoom"
					ghost={ghost}
					clipPresentation={clipPresentation}
					direction={direction}
				/>
			)}
			{lane.items
				.filter((item) => !hiddenIds.has(item.id))
				.map((item) => (
					<Item
						id={item.id}
						key={item.id}
						rowId={item.rowId}
						span={item.span}
						isSelected={
							context.selectAllBlocksActive ||
							isTimelineItemSelected(selection, "zoom", item.id)
						}
						onSelectId={selectHandlers?.zoom}
						zoomDepth={item.zoomDepth}
						zoomScale={item.zoomScale}
						zoomInDurationMs={context.zoomInDurationMs}
						zoomOutDurationMs={context.zoomOutDurationMs}
						zoomMode={item.zoomMode}
						variant="zoom"
					>
						{item.label}
					</Item>
				))}
		</>
	);
}

export function AnnotationLaneItems({ lane, context }: Omit<TrackItemsProps, "ghost">) {
	const { selection, selectHandlers, onKeyframeClick } = context;
	return lane.items.map((item) => (
		<Item
			id={item.id}
			key={item.id}
			rowId={item.rowId}
			span={item.span}
			isSelected={isTimelineItemSelected(selection, "annotation", item.id)}
			onSelectId={selectHandlers?.annotation}
			keyframeOffsetsMs={item.keyframeOffsetsMs}
			onKeyframeClick={onKeyframeClick}
			variant="annotation"
		>
			{item.label}
		</Item>
	));
}

interface AudioItemWithWaveformProps {
	item: TimelineRenderItem;
	waveformSpan: Span;
	isSelected: boolean;
	onSelectAudio?: (id: string | null) => void;
}

function AudioItemWithWaveform({
	item,
	waveformSpan,
	isSelected,
	onSelectAudio,
}: AudioItemWithWaveformProps) {
	const { peaks } = useTimelineAudioPeaks(item.audioPath ?? null);
	const normalizedWaveformSpan = useMemo(() => {
		const duration = Math.max(0, waveformSpan.end - waveformSpan.start);
		return { start: 0, end: duration };
	}, [waveformSpan.end, waveformSpan.start]);
	return (
		<Item
			id={item.id}
			rowId={item.rowId}
			span={item.span}
			isSelected={isSelected}
			onSelectId={onSelectAudio}
			variant="audio"
			waveformPeaks={peaks}
			waveformSegmentSpan={normalizedWaveformSpan}
			waveformGain={Math.max(0, Math.min(1, item.audioGain ?? 1))}
			waveformNormalize={Boolean(item.audioNormalize)}
		>
			{item.label}
		</Item>
	);
}

export function AudioLaneItems({ lane, context }: Omit<TrackItemsProps, "ghost">) {
	const { selection, selectHandlers, liveSpanPreviewById } = context;
	return lane.items.map((item) => (
		<AudioItemWithWaveform
			key={item.id}
			item={item}
			waveformSpan={liveSpanPreviewById?.[item.id] ?? item.span}
			isSelected={isTimelineItemSelected(selection, "audio", item.id)}
			onSelectAudio={selectHandlers?.audio}
		/>
	));
}
