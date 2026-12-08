export const AFTER_RECORDING_CARD_ACTIONS = [
	"edit",
	"open",
	"copy",
	"quickGif",
	"reveal",
	"delete",
	"close",
] as const;

export type AfterRecordingCardAction = (typeof AFTER_RECORDING_CARD_ACTIONS)[number];

/** What the card window shows; the main process owns the recording's paths. */
export type AfterRecordingCardPayload = {
	/** Changes for every new recording, so the card resets its local state. */
	id: number;
	fileName: string;
	mediaUrl: string | null;
	bytes: number;
	gifFileName?: string;
	gifReady?: boolean;
};

/**
 * Why a card action failed. Main sends only this code and logs the technical detail; the card
 * shows the matching message in the user's language (`afterRecordingCardErrorMessage`).
 */
export type AfterRecordingCardError =
	/** The card's recording was closed or replaced. */
	| "unavailable"
	/** The recording file is gone (moved or deleted elsewhere). */
	| "missing"
	/** Delete refuses files outside the recordings folder. */
	| "outsideRecordings"
	| "failed";

export type AfterRecordingCardActionResult =
	| { success: true }
	| { success: false; error: AfterRecordingCardError };

export const SYSTEM_STOP_SAVED_MESSAGE = "Recording saved after macOS stopped screen sharing.";
