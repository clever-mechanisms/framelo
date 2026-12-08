export interface CaptionCue {
	id: string;
	startMs: number;
	endMs: number;
	text: string;
	words?: CaptionCueWord[];
	/** Language whisper transcribed the cue in (e.g. "de"); picks the filler words to cut. */
	language?: string;
}

export interface CaptionCueWord {
	text: string;
	startMs: number;
	endMs: number;
	leadingSpace?: boolean;
}

export type AutoCaptionAnimation = "none" | "fade" | "rise" | "pop";
export type CaptionFontWeight = 400 | 600 | 700 | 800;
export type CaptionVerticalPosition = "bottom" | "middle" | "top";
export type CaptionHighlightMode = "none" | "color" | "pill" | "scale";

export interface AutoCaptionSettings {
	enabled: boolean;
	/** Show the hover ghost on the timeline caption track for click-to-add. */
	timelineQuickAdd: boolean;
	language: string;
	fontFamily: string;
	fontSize: number;
	fontWeight: CaptionFontWeight;
	bottomOffset: number;
	verticalPosition: CaptionVerticalPosition;
	maxWidth: number;
	maxRows: number;
	animationStyle: AutoCaptionAnimation;
	boxRadius: number;
	textColor: string;
	inactiveTextColor: string;
	activeTextColor: string;
	backgroundColor: string;
	backgroundOpacity: number;
	strokeWidth: number;
	strokeColor: string;
	textShadow: boolean;
	uppercase: boolean;
	highlightMode: CaptionHighlightMode;
	highlightColor: string;
}

export function getDefaultCaptionFontFamily() {
	return '"SF Pro Text", "SF Pro Display", "Helvetica Neue", sans-serif';
}

/** Whether auto captions are visible for rendering/burn-in (enabled with at least one cue). */
export function hasVisibleCaptions(
	settings: Pick<AutoCaptionSettings, "enabled"> | null | undefined,
	cues: readonly Pick<CaptionCue, "startMs" | "endMs" | "text">[] | null | undefined,
): boolean {
	return Boolean(settings?.enabled && cues && cues.length > 0);
}

/** Keeps finite, non-empty caption cues as plain `{ startMs, endMs, text }` entries for subtitle export. */
export function filterExportableCaptionCues(
	cues: readonly Pick<CaptionCue, "startMs" | "endMs" | "text">[],
): Array<{ startMs: number; endMs: number; text: string }> {
	return cues
		.filter(
			(cue) =>
				Number.isFinite(cue.startMs) &&
				Number.isFinite(cue.endMs) &&
				cue.endMs > cue.startMs &&
				typeof cue.text === "string" &&
				cue.text.trim().length > 0,
		)
		.map(({ startMs, endMs, text }) => ({ startMs, endMs, text }));
}

export const DEFAULT_AUTO_CAPTION_SETTINGS: AutoCaptionSettings = {
	enabled: false,
	timelineQuickAdd: true,
	language: "auto",
	fontFamily: getDefaultCaptionFontFamily(),
	fontSize: 30,
	fontWeight: 400,
	bottomOffset: 3,
	verticalPosition: "bottom",
	maxWidth: 62,
	maxRows: 1,
	animationStyle: "fade",
	boxRadius: 17.5,
	textColor: "#FFFFFF",
	inactiveTextColor: "#A3A3A3",
	activeTextColor: "#FFFFFF",
	backgroundColor: "#000000",
	backgroundOpacity: 0.9,
	strokeWidth: 0,
	strokeColor: "#000000",
	textShadow: false,
	uppercase: false,
	highlightMode: "none",
	highlightColor: "#6366F1",
};
