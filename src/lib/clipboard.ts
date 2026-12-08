/**
 * Clipboard helper.
 * Tries Electron native clipboard IPC first, then navigator.clipboard. The deprecated
 * document.execCommand("copy") fallback is gone: the preload always exposes the IPC path.
 *
 * @param text - The text string to copy to the clipboard.
 * @returns Promise resolving to true if copying succeeded, false otherwise.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
	if (typeof window !== "undefined" && window.electronAPI?.writeClipboardText) {
		try {
			const result = await window.electronAPI.writeClipboardText(text);
			if (result?.success) {
				return true;
			}
		} catch {
			// Fall through to browser clipboard
		}
	}

	if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			// Both copy paths failed
		}
	}

	return false;
}
