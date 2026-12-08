import { useTimelineContext } from "dnd-timeline";
import { memo } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import { type ClipPresentation, getPlayheadDisplayTime } from "../../core/clipPresentation";
import type { ZoomActivityTick } from "../../core/zoomActivityTicks";

export const ZoomActivityTicks = memo(function ZoomActivityTicks({
	ticks,
	clips,
}: {
	ticks: readonly ZoomActivityTick[];
	clips: ClipPresentation[];
}) {
	const { range, valueToPixels, direction } = useTimelineContext();
	const t = useScopedT("timeline");
	const label = {
		click: t("zoom.clickActivity", "Click"),
		typing: t("zoom.typingActivity", "Typing"),
	};
	return (
		<div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
			{ticks
				.filter((tick) => tick.timeMs >= range.start && tick.timeMs <= range.end)
				.map(({ timeMs, kind }) => (
					<span
						key={`${kind}-${timeMs}`}
						data-zoom-activity={kind}
						aria-label={label[kind]}
						role="img"
						className={`absolute bottom-0 w-0.5 rounded-full ${kind === "click" ? "h-2 bg-accent/70" : "h-1 bg-foreground/60"}`}
						style={{
							[direction === "rtl" ? "right" : "left"]: valueToPixels(
								getPlayheadDisplayTime(timeMs, clips) - range.start,
							),
						}}
					/>
				))}
		</div>
	);
});
