import type { Translator } from "@/contexts/I18nContext";
import { formatZoomScaleLabel, ZOOM_DEPTH_SCALES, type ZoomDepth } from "@/lib/scene/model/zoom";

export type ItemVariant = "zoom" | "clip" | "annotation" | "audio" | "caption";

export function getZoomDepthLabel(zoomDepth: number, zoomScale?: number) {
	return formatZoomScaleLabel(
		zoomScale ?? ZOOM_DEPTH_SCALES[zoomDepth as ZoomDepth] ?? zoomDepth,
	);
}

/** Same names as the selected-zoom panel ("Where to look"); the block shows a short form. */
export function getZoomModeLabels(t: Translator, zoomMode: "auto" | "manual") {
	if (zoomMode === "manual") {
		return {
			zoomModeLabel: t("settings.zoom.fixedSpot", "Fixed spot"),
			zoomModeShortLabel: t("timeline.zoom.modeShort.manual", "Fixed"),
		};
	}
	return {
		zoomModeLabel: t("settings.zoom.followCursor", "Follow the cursor"),
		zoomModeShortLabel: t("timeline.zoom.modeShort.auto", "Cursor"),
	};
}

/** Accessible name of a clip block: its speed (when not 1×) and its time range. */
export function getClipAriaLabel(clipSpeedLabel: string | null, timeLabel: string) {
	const speed = clipSpeedLabel ? ` ${clipSpeedLabel}` : "";
	return `Clip${speed} · ${timeLabel}`;
}

/** Tooltip of a block's label: what it is, then its time range. */
export function getItemTitle(
	isZoom: boolean,
	zoomDepth: number,
	zoomModeLabel: string,
	children: React.ReactNode,
	timeLabel: string,
	zoomScale?: number,
) {
	let subject = "Clip";
	if (isZoom) subject = `${getZoomDepthLabel(zoomDepth, zoomScale)} · ${zoomModeLabel}`;
	else if (typeof children === "string") subject = children;
	return `${subject} · ${timeLabel}`;
}
