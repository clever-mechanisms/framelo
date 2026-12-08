import { useTimelineContext } from "dnd-timeline";
import { type RefObject, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { editorPlayheadChannel } from "../../../videoPlayback/playbackTimeThrottle";
import { usePlayheadTime } from "../../../videoPlayback/playheadStore";
import {
	type ClipPresentation,
	getPlayheadDisplayTime,
	getTimeAtClipSeam,
} from "../../core/clipPresentation";
import { formatPlayheadTime } from "../../core/time";
import { followTimelineDrag } from "../../hooks/utils/timelineDrag";

interface PlaybackCursorProps {
	clips: ClipPresentation[];
	videoDurationMs: number;
	onSeek?: (time: number) => void;
	timelineRef: RefObject<HTMLDivElement | null>;
	keyframes?: { id: string; time: number }[];
	isLoading?: boolean;
}

/**
 * The only part of the timeline that follows the committed playhead (~20 Hz while playing):
 * it subscribes to the playhead store itself so a tick re-renders this leaf, not the timeline.
 */
export default function PlaybackCursor({
	clips,
	videoDurationMs,
	onSeek,
	timelineRef,
	keyframes = [],
	isLoading = false,
}: PlaybackCursorProps) {
	const currentTimeMs = Math.round(usePlayheadTime() * 1000);
	const { sidebarWidth, direction, range, valueToPixels, pixelsToValue } = useTimelineContext();
	const sideProperty = direction === "rtl" ? "right" : "left";
	const [isDragging, setIsDragging] = useState(false);
	const [isHovered, setIsHovered] = useState(false);
	const lineRef = useRef<HTMLDivElement | null>(null);
	const layoutRef = useRef({
		clips,
		videoDurationMs,
		range,
		valueToPixels,
		sidebarWidth,
		sideProperty,
	});
	layoutRef.current = {
		clips,
		videoDurationMs,
		range,
		valueToPixels,
		sidebarWidth,
		sideProperty,
	};

	// The editor commits playhead state at a reduced rate during playback; move the
	// line every frame directly so it stays smooth without re-rendering the editor.
	useEffect(
		() =>
			editorPlayheadChannel.subscribe((timeSeconds) => {
				const line = lineRef.current;
				if (!line || !editorPlayheadChannel.isPlaying) return;
				const layout = layoutRef.current;
				if (layout.videoDurationMs <= 0) return;
				const timeMs = Math.min(Math.round(timeSeconds * 1000), layout.videoDurationMs);
				if (timeMs < layout.range.start || timeMs > layout.range.end) return;
				const frameOffset = layout.valueToPixels(
					getPlayheadDisplayTime(timeMs, layout.clips) - layout.range.start,
				);
				line.style.setProperty(
					layout.sideProperty,
					`${layout.sidebarWidth + frameOffset}px`,
				);
			}),
		[],
	);

	useEffect(() => {
		if (!isDragging) return;

		const handleMouseMove = (e: MouseEvent) => {
			if (!timelineRef.current || !onSeek) return;
			const rect = timelineRef.current.getBoundingClientRect();
			const clickX =
				direction === "rtl"
					? rect.right - sidebarWidth - e.clientX
					: e.clientX - rect.left - sidebarWidth;
			const relativeMs = pixelsToValue(clickX);
			let absoluteMs = getTimeAtClipSeam(
				Math.max(0, Math.min(range.start + relativeMs, videoDurationMs)),
				clips,
			);

			const snapThresholdMs = 150;
			const nearbyKeyframe = keyframes.find(
				(kf) =>
					Math.abs(kf.time - absoluteMs) <= snapThresholdMs &&
					kf.time >= range.start &&
					kf.time <= range.end,
			);
			if (nearbyKeyframe) absoluteMs = nearbyKeyframe.time;

			onSeek(absoluteMs / 1000);
		};

		return followTimelineDrag(handleMouseMove, () => setIsDragging(false));
	}, [
		isDragging,
		clips,
		onSeek,
		timelineRef,
		sidebarWidth,
		range.start,
		range.end,
		videoDurationMs,
		pixelsToValue,
		keyframes,
		direction,
	]);

	if (videoDurationMs <= 0 || currentTimeMs < 0) return null;
	const clampedTime = Math.min(currentTimeMs, videoDurationMs);
	if (clampedTime < range.start || clampedTime > range.end) return null;

	const offset = valueToPixels(getPlayheadDisplayTime(clampedTime, clips) - range.start);

	const expanded = isHovered || isDragging || isLoading;
	// Keep the timestamp inside the viewport even at either end of the timeline.
	const width = valueToPixels(range.end - range.start);
	const capShift = Math.max(0, 34 - offset) - Math.max(0, 34 - (width - offset));
	let capOffset = 0;
	if (expanded) capOffset = direction === "rtl" ? -capShift : capShift;
	return (
		<div data-testid="timeline-playhead" className="absolute inset-0 z-50 pointer-events-none">
			<div
				ref={lineRef}
				className="absolute top-0 bottom-0 w-px bg-red-500"
				style={{ [sideProperty]: sidebarWidth + offset }}
			>
				<button
					type="button"
					aria-label={`Playhead ${formatPlayheadTime(clampedTime)}`}
					data-testid="playhead-cap"
					onMouseEnter={() => setIsHovered(true)}
					onMouseLeave={() => setIsHovered(false)}
					onFocus={() => setIsHovered(true)}
					onBlur={() => setIsHovered(false)}
					onClick={(event) => event.stopPropagation()}
					onMouseDown={(event) => {
						if (event.button !== 0) return;
						event.preventDefault();
						event.stopPropagation();
						setIsDragging(true);
					}}
					className="absolute top-0 h-4 rounded-full bg-red-500 text-white cursor-ew-resize pointer-events-auto overflow-hidden transition-[width,transform] duration-150"
					style={{
						width: expanded ? 68 : 16,
						left: "50%",
						transform: `translateX(calc(-50% + ${capOffset}px))`,
					}}
				>
					<span
						className={cn(
							"block whitespace-nowrap text-2xs font-medium tabular-nums transition-opacity",
							expanded ? "opacity-100" : "opacity-0",
						)}
					>
						{formatPlayheadTime(clampedTime)}
					</span>
				</button>
			</div>
		</div>
	);
}
