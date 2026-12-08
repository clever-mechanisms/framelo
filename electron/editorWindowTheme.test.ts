import { describe, expect, it } from "vitest";
import {
	EDITOR_WINDOW_BACKGROUND_DARK,
	EDITOR_WINDOW_BACKGROUND_LIGHT,
	resolveEditorWindowBackgroundColor,
} from "./editorWindowTheme";

describe("resolveEditorWindowBackgroundColor", () => {
	it("follows an explicit theme preference", () => {
		expect(resolveEditorWindowBackgroundColor("dark", false)).toBe(
			EDITOR_WINDOW_BACKGROUND_DARK,
		);
		expect(resolveEditorWindowBackgroundColor("light", true)).toBe(
			EDITOR_WINDOW_BACKGROUND_LIGHT,
		);
	});

	it("follows the system theme otherwise", () => {
		expect(resolveEditorWindowBackgroundColor("system", true)).toBe(
			EDITOR_WINDOW_BACKGROUND_DARK,
		);
		expect(resolveEditorWindowBackgroundColor(null, false)).toBe(
			EDITOR_WINDOW_BACKGROUND_LIGHT,
		);
		expect(resolveEditorWindowBackgroundColor(undefined, true)).toBe(
			EDITOR_WINDOW_BACKGROUND_DARK,
		);
	});
});
