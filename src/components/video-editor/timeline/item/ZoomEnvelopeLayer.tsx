import type { Span } from "dnd-timeline";
import type { ZoomLaneVisuals } from "../core/zoomActivityTicks";

export function ZoomEnvelopeLayer({
	durationMs,
	displaySpan,
	range,
	zoomInDurationMs = 350,
	zoomOutDurationMs = 350,
	rtl,
}: Pick<ZoomLaneVisuals, "zoomInDurationMs" | "zoomOutDurationMs"> & {
	durationMs: number;
	displaySpan: Span;
	range: Span;
	rtl: boolean;
}) {
	const percent = (ms: number) => Math.min(45, (100 * Math.max(0, ms)) / Math.max(1, durationMs));
	const width = displaySpan.end - displaySpan.start;
	const start = Math.max(range.start, displaySpan.start);
	const visible = Math.min(range.end, displaySpan.end) - start;
	if (visible <= 0) return null;
	return (
		<div
			aria-hidden="true"
			data-zoom-envelope="true"
			className="pointer-events-none absolute inset-y-0 flex"
			style={{
				width: `${(100 * width) / visible}%`,
				[rtl ? "right" : "left"]: `${(100 * (displaySpan.start - start)) / visible}%`,
				flexDirection: rtl ? "row-reverse" : "row",
				direction: "ltr",
			}}
		>
			<span
				data-zoom-ramp-in
				className={
					rtl
						? "bg-linear-to-l from-transparent to-white/15"
						: "bg-linear-to-r from-transparent to-white/15"
				}
				style={{ width: `${percent(zoomInDurationMs)}%` }}
			/>
			<span data-zoom-hold className="flex-1 bg-white/15" />
			<span
				data-zoom-ramp-out
				className={
					rtl
						? "bg-linear-to-l from-white/15 to-transparent"
						: "bg-linear-to-r from-white/15 to-transparent"
				}
				style={{ width: `${percent(zoomOutDurationMs)}%` }}
			/>
		</div>
	);
}
