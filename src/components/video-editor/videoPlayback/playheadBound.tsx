import type { ComponentProps } from "react";
import { type ClipRegion, mapTimelineTimeToSourceTime } from "@/lib/scene/model/clips";
import { WebcamCropControl } from "../crop/WebcamCropControl";
import { usePlayheadTime } from "./playheadStore";

/**
 * Leaves that follow the committed playhead subscribe here instead of receiving the time
 * from the editor root, so a playhead tick re-renders them alone.
 */

/** The committed playhead mapped to source time (ms) through the clip sequence. */
export function usePlayheadSourceTimeMs(clipRegions: ClipRegion[]): number {
	const timelineTime = usePlayheadTime();
	return mapTimelineTimeToSourceTime(timelineTime * 1000, clipRegions);
}

export function PlayheadTimeLabel({
	className,
	format,
}: {
	className?: string;
	format: (seconds: number) => string;
}) {
	const time = usePlayheadTime();
	return <span className={className}>{format(time)}</span>;
}

type PlayheadWebcamCropControlProps = Omit<
	ComponentProps<typeof WebcamCropControl>,
	"previewCurrentTime"
> & { clipRegions: ClipRegion[] };

export function PlayheadWebcamCropControl({
	clipRegions,
	...props
}: PlayheadWebcamCropControlProps) {
	const previewCurrentTime = usePlayheadSourceTimeMs(clipRegions) / 1000;
	return <WebcamCropControl {...props} previewCurrentTime={previewCurrentTime} />;
}
