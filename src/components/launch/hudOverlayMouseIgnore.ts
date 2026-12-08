/**
 * The HUD renderer asks main to toggle native mouse passthrough on hover. The
 * `mouseover` listener fires on every element boundary, so most requests repeat
 * the previous value. Repeats inside a short window are dropped. They are not
 * dropped forever because main can change the native state on its own (for
 * example when recording starts), and a later hover must be able to reassert it.
 */
const HUD_IGNORE_MOUSE_DEDUPE_WINDOW_MS = 200;

export function createHudOverlayIgnoreMouseSender({
	send,
	now,
	dedupeWindowMs = HUD_IGNORE_MOUSE_DEDUPE_WINDOW_MS,
}: {
	send: (ignore: boolean) => void;
	now: () => number;
	dedupeWindowMs?: number;
}) {
	let lastSent: { ignore: boolean; at: number } | null = null;

	return (ignore: boolean, options?: { dedupe?: boolean }) => {
		const at = now();
		if (options?.dedupe && lastSent?.ignore === ignore && at - lastSent.at < dedupeWindowMs) {
			return false;
		}

		lastSent = { ignore, at };
		send(ignore);
		return true;
	};
}

/** Shared by every HUD sender so the dedupe sees the real last request. */
export const setHudOverlayIgnoreMouse = createHudOverlayIgnoreMouseSender({
	send: (ignore) => window.electronAPI.hudOverlaySetIgnoreMouse(ignore),
	now: () => Date.now(),
});
