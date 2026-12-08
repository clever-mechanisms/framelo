import { expect, type Locator, type Page } from "@playwright/test";
import type { FrameloApp } from "./app";

/**
 * Steps many flows share. Each one drives the UI the way a user does and waits for what the user
 * would see, so a test reads as the flow it covers.
 */

/** A first launch asks for recording permissions over the Library; this closes that dialog. */
export async function dismissPermissionsOnboarding(editor: Page): Promise<void> {
	const dialog = editor.getByRole("dialog", { name: "Recording permissions" });
	await dialog.getByRole("button", { name: "Close" }).click();
	await expect(dialog).toHaveCount(0);
}

/** The Library's Import button with `filePath` picked in the open dialog; waits for the editor. */
export async function importVideo(app: FrameloApp, editor: Page, filePath: string): Promise<void> {
	await app.stubOpenDialog([filePath]);
	const dashboard = editor.getByRole("dialog", { name: "Projects dashboard" });
	await dashboard.getByRole("button", { name: "Import", exact: true }).click();
	await expect(timelineClips(editor).first()).toBeVisible();
	// The clip can land while the dashboard is still animating out; its header would make
	// editor-wide landmark queries ambiguous until it is gone.
	await expect(dashboard).toHaveCount(0);
}

/** Opens the editor's Export sheet. */
export async function openExportSheet(editor: Page) {
	await editor.getByRole("button", { name: "Export", exact: true }).click();
	const sheet = editor.getByRole("dialog", { name: "Export", exact: true });
	await expect(sheet).toBeVisible();
	return sheet;
}

/** Picks an option of one of the sheet's choice groups ("Resolution", "Smoothness", …). */
export async function pickExportChoice(sheet: Locator, group: string, option: string) {
	const row = sheet.getByRole("grid", { name: group }).getByRole("row", { name: option });
	await row.click();
	await expect(row).toHaveAttribute("aria-selected", "true");
}

/**
 * Starts the export with `output` picked in the save window that opens when the file is ready,
 * and waits for the sheet to close.
 */
export async function exportTo(app: FrameloApp, sheet: Locator, output: string) {
	await app.stubSaveDialog(output);
	await sheet.getByRole("button", { name: /^Export (video|GIF)$/ }).click();
	await expect(sheet).toHaveCount(0, { timeout: 120_000 });
}

/** The clips on the timeline's video track (their accessible names carry their speed and time range). */
export function timelineClips(editor: Page) {
	return editor.getByRole("button", { name: /^Clip( \S+x)? · / });
}

/** The editor header's status line: save state, then length and size ("Saved · 0:04 · …"). */
export function saveStatus(editor: Page) {
	return editor.locator("[data-editor-header-status]");
}
