/**
 * Background colors of the editor page (see the boot styles in index.html). The window
 * is created with the same color so nothing flashes black before the first paint.
 */
export const EDITOR_WINDOW_BACKGROUND_LIGHT = "#f6f6f7";
export const EDITOR_WINDOW_BACKGROUND_DARK = "#171719";

export function resolveEditorWindowBackgroundColor(
	themePreference: unknown,
	systemPrefersDark: boolean,
): string {
	const dark = themePreference === "dark" || (themePreference !== "light" && systemPrefersDark);
	return dark ? EDITOR_WINDOW_BACKGROUND_DARK : EDITOR_WINDOW_BACKGROUND_LIGHT;
}
