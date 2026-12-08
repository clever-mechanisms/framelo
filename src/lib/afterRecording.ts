// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src-tauri/src/general_settings.rs
// (PostStudioRecordingBehaviour: OpenEditor is the default, ShowOverlay opts into the card) and
// apps/desktop/src/routes/recordings-overlay.tsx (card metadata line: m:ss duration, MB size).

import {
	AFTER_RECORDING_CARD_ACTIONS,
	type AfterRecordingCardAction,
	type AfterRecordingCardActionResult,
	type AfterRecordingCardError,
	type AfterRecordingCardPayload,
} from "../../shared/domain/afterRecording";

export { AFTER_RECORDING_CARD_ACTIONS };
export type {
	AfterRecordingCardAction,
	AfterRecordingCardActionResult,
	AfterRecordingCardError,
	AfterRecordingCardPayload,
};

/** App setting (main-process store) that picks what happens after a recording stops. */
export const AFTER_RECORDING_SETTING = "framelo.recording.after-recording";

export const AFTER_RECORDING_BEHAVIOURS = ["openEditor", "showCard"] as const;
export type AfterRecordingBehaviour = (typeof AFTER_RECORDING_BEHAVIOURS)[number];
export const DEFAULT_AFTER_RECORDING_BEHAVIOUR: AfterRecordingBehaviour = "openEditor";

/** Anything other than an explicit "showCard" keeps the editor, like Cap's `#[default] OpenEditor`. */
export function parseAfterRecordingBehaviour(value: unknown): AfterRecordingBehaviour {
	return value === "showCard" ? "showCard" : DEFAULT_AFTER_RECORDING_BEHAVIOUR;
}

export function isAfterRecordingCardAction(value: unknown): value is AfterRecordingCardAction {
	return (
		typeof value === "string" &&
		(AFTER_RECORDING_CARD_ACTIONS as readonly string[]).includes(value)
	);
}

const AFTER_RECORDING_CARD_FAILED_MESSAGES: Record<
	AfterRecordingCardAction,
	{ key: string; fallback: string }
> = {
	quickGif: { key: "afterRecordingCard.actionFailed", fallback: "That didn’t work." },
	edit: {
		key: "afterRecordingCard.errors.editFailed",
		fallback: "Couldn’t open the recording in the editor.",
	},
	open: { key: "afterRecordingCard.errors.openFailed", fallback: "Couldn’t open the recording." },
	copy: { key: "afterRecordingCard.errors.copyFailed", fallback: "Couldn’t copy the recording." },
	reveal: {
		key: "afterRecordingCard.errors.revealFailed",
		fallback: "Couldn’t show the recording in its folder.",
	},
	delete: {
		key: "afterRecordingCard.errors.deleteFailed",
		fallback: "Couldn’t move the recording to the Trash.",
	},
	close: { key: "afterRecordingCard.actionFailed", fallback: "That didn’t work." },
};

/** The `launch` i18n key (and English fallback) for a failed card action. */
export function afterRecordingCardErrorMessage(
	action: AfterRecordingCardAction,
	error: AfterRecordingCardError,
): { key: string; fallback: string } {
	switch (error) {
		case "unavailable":
			return {
				key: "afterRecordingCard.errors.unavailable",
				fallback: "This recording is no longer available.",
			};
		case "missing":
			return {
				key: "afterRecordingCard.errors.missing",
				fallback: "The recording file can’t be found. It may have been moved or deleted.",
			};
		case "outsideRecordings":
			return {
				key: "afterRecordingCard.errors.outsideRecordings",
				fallback: "Only recordings in the recordings folder can be deleted here.",
			};
		case "failed":
			return AFTER_RECORDING_CARD_FAILED_MESSAGES[action];
	}
}

/** `m:ss` like Cap's card (`Math.floor(d / 60)}:{Math.floor(d % 60).padStart(2, "0")`). */
export function formatCardDuration(seconds: number): string | null {
	if (!Number.isFinite(seconds) || seconds < 0) return null;
	const whole = Math.floor(seconds);
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Cap prints `size.toFixed(2) MB`; this keeps MB under a gigabyte and switches to GB above. */
export function formatCardSize(bytes: number): string | null {
	if (!Number.isFinite(bytes) || bytes <= 0) return null;
	const megabytes = bytes / (1024 * 1024);
	if (megabytes >= 1024) return `${(megabytes / 1024).toFixed(2)} GB`;
	return `${megabytes.toFixed(megabytes >= 100 ? 0 : 1)} MB`;
}

export type CardRect = { x: number; y: number; width: number; height: number };

/** Window size: an 8 px transparent gutter around the 324 px card (16:9 preview + text + actions). */
export const AFTER_RECORDING_CARD_WIDTH = 340;
export const AFTER_RECORDING_CARD_HEIGHT = 320;
export const AFTER_RECORDING_CARD_MARGIN = 16;

/**
 * Cap's overlay lists new recordings in the bottom-left corner of the screen, away from
 * the recorder bar (bottom centre). The card sits there on the display the recorder bar uses,
 * shrunk to fit a work area smaller than the card.
 */
export function getAfterRecordingCardBounds(workArea: CardRect): CardRect {
	const width = Math.min(AFTER_RECORDING_CARD_WIDTH, Math.max(0, workArea.width));
	const height = Math.min(AFTER_RECORDING_CARD_HEIGHT, Math.max(0, workArea.height));
	const marginX = Math.min(
		AFTER_RECORDING_CARD_MARGIN,
		Math.max(0, (workArea.width - width) / 2),
	);
	const marginY = Math.min(
		AFTER_RECORDING_CARD_MARGIN,
		Math.max(0, (workArea.height - height) / 2),
	);
	return {
		x: Math.round(workArea.x + marginX),
		y: Math.round(workArea.y + workArea.height - height - marginY),
		width: Math.round(width),
		height: Math.round(height),
	};
}

export function getAfterRecordingCollapsedBounds(workArea: CardRect): CardRect {
	const card = getAfterRecordingCardBounds(workArea);
	const height = Math.min(96, card.height);
	return {
		x: workArea.x,
		y: card.y + Math.round((card.height - height) / 2),
		width: Math.min(36, card.width),
		height,
	};
}
