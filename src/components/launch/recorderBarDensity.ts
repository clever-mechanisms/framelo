/**
 * The recorder bar must fit its HUD window (1040 DIP, less on small displays)
 * with any device name and in every locale. When it does not, labels shrink in
 * steps: long source and device names get shorter, then the source and the
 * other "What to record" option shorter still, then the toggle labels go, then
 * the other option's label, then device names too. Status words such as
 * "Mic off" are never cut short, only hidden in the last step. Icons,
 * accessible names and tooltips always stay.
 */
const RECORDER_BAR_DENSITIES = [
	"full",
	"compact",
	"condensed",
	"tight",
	"narrow",
	"minimal",
] as const;
export type RecorderBarDensity = (typeof RECORDER_BAR_DENSITIES)[number];

/**
 * - `source`: the chosen screen, window or area.
 * - `choice`: the other "What to record" option ("Window", or the last screen).
 * - `device`: a microphone or camera name.
 * - `status`: a short state word in a device pill ("Mic off", "Camera off").
 * - `toggle`: the label of an on/off button ("System audio").
 * - `value`: a short value ("3s", "Off").
 */
export type RecorderBarLabelKind = "source" | "choice" | "device" | "status" | "toggle" | "value";

const UNCAPPED = Number.POSITIVE_INFINITY;

// "condensed" narrows names before "tight" drops the toggle labels: a labeled
// "System audio" is worth more than a few more letters of a display name.
const LABEL_MAX_WIDTH: Record<RecorderBarLabelKind, Record<RecorderBarDensity, number>> = {
	source: { full: 168, compact: 128, condensed: 112, tight: 112, narrow: 96, minimal: 96 },
	choice: { full: 168, compact: 96, condensed: 72, tight: 72, narrow: 0, minimal: 0 },
	// Device names stop at 96 px, which keeps names such as "MacBook Pro" whole,
	// until the last step.
	device: { full: 120, compact: 96, condensed: 96, tight: 96, narrow: 96, minimal: 0 },
	status: {
		full: UNCAPPED,
		compact: UNCAPPED,
		condensed: UNCAPPED,
		tight: UNCAPPED,
		narrow: UNCAPPED,
		minimal: 0,
	},
	toggle: { full: 180, compact: 180, condensed: 180, tight: 0, narrow: 0, minimal: 0 },
	value: { full: 72, compact: 72, condensed: 72, tight: 72, narrow: 72, minimal: 72 },
};

/** Space between a label and the icon before it. */
export const RECORDER_BAR_LABEL_GAP = 6;

/** Keeps the bar this far from both window edges. */
export const RECORDER_BAR_EDGE_MARGIN = 16;

export function getRecorderBarLabelMaxWidth(
	kind: RecorderBarLabelKind,
	density: RecorderBarDensity,
): number {
	return LABEL_MAX_WIDTH[kind][density];
}

/** Width a label takes at a density, including its gap; 0 when hidden. */
export function getRecorderBarLabelWidth(
	kind: RecorderBarLabelKind,
	density: RecorderBarDensity,
	naturalWidth: number,
): number {
	const maxWidth = getRecorderBarLabelMaxWidth(kind, density);
	if (maxWidth === 0) return 0;
	return Math.min(Math.max(0, naturalWidth), maxWidth) + RECORDER_BAR_LABEL_GAP;
}

export interface RecorderBarLabelMeasure {
	kind: RecorderBarLabelKind;
	/** Width of the whole text, even while it is truncated or hidden. */
	naturalWidth: number;
}

/**
 * The roomiest density whose predicted width fits. The prediction starts from
 * the bar's width at the density it is rendered with and swaps each label's
 * current width for its width at the candidate density.
 */
export function chooseRecorderBarDensity({
	barWidth,
	availableWidth,
	current,
	labels,
}: {
	barWidth: number;
	availableWidth: number;
	current: RecorderBarDensity;
	labels: RecorderBarLabelMeasure[];
}): RecorderBarDensity {
	for (const density of RECORDER_BAR_DENSITIES) {
		let predicted = barWidth;
		for (const label of labels) {
			predicted +=
				getRecorderBarLabelWidth(label.kind, density, label.naturalWidth) -
				getRecorderBarLabelWidth(label.kind, current, label.naturalWidth);
		}
		if (predicted <= availableWidth) return density;
	}
	return "minimal";
}
