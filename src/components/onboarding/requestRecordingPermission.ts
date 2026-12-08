export type RecordingPermission = "screen" | "accessibility" | "microphone" | "camera";

/**
 * Asks for a permission, or opens its System Settings pane. Throws main's error, else
 * `requestFailed` when the Accessibility request fails and `openFailed` for anything else.
 */
export async function requestRecordingPermission(
	key: RecordingPermission,
	{ openFailed, requestFailed = openFailed }: { openFailed: string; requestFailed?: string },
): Promise<void> {
	if (key === "accessibility") {
		const result = await window.electronAPI.requestAccessibilityPermission();
		if (!result.success) throw new Error(result.error || requestFailed);
		if (result.trusted) return;
		const opened = await window.electronAPI.openAccessibilityPreferences();
		if (!opened.success) throw new Error(opened.error || openFailed);
		return;
	}
	const result =
		key === "screen"
			? await window.electronAPI.openScreenRecordingPreferences()
			: await window.electronAPI.requestMediaAccess(key);
	if (!result.success) throw new Error(result.error || openFailed);
}
