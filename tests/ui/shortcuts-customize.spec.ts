import { openEditor, seekToFraction } from "./support/preview-editor";
import { expect, type Page, test } from "./test";

test.describe.configure({ timeout: 60000 });

async function openShortcutsDialog(page: Page) {
	await page.keyboard.press("Meta+Comma");
	const home = page.getByRole("dialog", { name: "Projects dashboard" });
	await home
		.getByRole("navigation", { name: "Preferences sections" })
		.getByRole("button", { name: "Keyboard shortcuts", exact: true })
		.click();
	await home.getByRole("button", { name: "Customize…", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts", exact: true });
	await expect(dialog).toBeVisible();
	return { home, dialog };
}

test("editor shortcuts are rebound, swapped on conflict, refused when reserved, and saved", async ({
	page,
}) => {
	await openEditor(page, () => {
		window.electronAPI.saveShortcuts = async (config) => {
			document.documentElement.dataset.savedShortcuts = JSON.stringify(config);
			return { success: true };
		};
	});
	const { home, dialog } = await openShortcutsDialog(page);
	const change = (action: string) =>
		dialog.getByRole("button", { name: new RegExp(`^Change ${action} shortcut`) });

	// Escape stops listening without changing anything.
	await change("Add zoom").click();
	await expect(dialog.getByRole("button", { name: /^Add zoom: Press a key/ })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(change("Add zoom")).toHaveAccessibleName(/currently Z$/);

	// A modifier alone keeps listening; a fixed shortcut is refused.
	await change("Add zoom").click();
	await page.keyboard.press("Shift");
	await page.keyboard.press("Meta+Comma");
	await expect(page.getByText(/reserved for "Open preferences"/)).toBeVisible();
	await expect(change("Add zoom")).toHaveAccessibleName(/currently Z$/);

	// Another action's key: cancel keeps both, swap trades them.
	await change("Add zoom").click();
	await page.keyboard.press("c");
	await expect(dialog.getByText("Split at playhead", { exact: false }).last()).toBeVisible();
	await expect(dialog.getByText(/Already used by/)).toBeVisible();
	await dialog.getByRole("button", { name: "Cancel", exact: true }).first().click();
	await expect(dialog.getByText(/Already used by/)).toHaveCount(0);
	await expect(change("Add zoom")).toHaveAccessibleName(/currently Z$/);
	await change("Add zoom").click();
	await page.keyboard.press("c");
	await dialog.getByRole("button", { name: "Swap", exact: true }).click();
	await expect(change("Add zoom")).toHaveAccessibleName(/currently C$/);
	await expect(change("Split at playhead")).toHaveAccessibleName(/currently Z$/);

	// Reset brings the defaults back (until saved), then a free key with modifiers.
	await dialog.getByRole("button", { name: "Reset to defaults", exact: true }).click();
	await expect(page.getByText("Reset to default shortcuts — click Save to apply")).toBeVisible();
	await expect(change("Add zoom")).toHaveAccessibleName(/currently Z$/);
	await change("Add zoom").click();
	await page.keyboard.press("Alt+Shift+KeyQ");
	await expect(change("Add zoom")).toHaveAccessibleName(/currently ⇧⌥Q$|currently ⌥⇧Q$/);
	await change("Add zoom").click();
	await page.keyboard.press("q");
	await expect(change("Add zoom")).toHaveAccessibleName(/currently Q$/);
	await dialog.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page.getByText("Keyboard shortcuts saved")).toBeVisible();
	await expect(dialog).toHaveCount(0);
	await expect(page.locator("html")).toHaveAttribute(
		"data-saved-shortcuts",
		/"addZoom":\{"key":"q"\}/,
	);

	// Back in the editor, Q adds a zoom and Z no longer does.
	// (Focus is back in Preferences once the dialog is gone.)
	await home.getByRole("region", { name: "Preferences" }).click({ position: { x: 4, y: 4 } });
	await page.keyboard.press("Escape");
	await expect(home).toHaveCount(0);
	const zooms = page.locator('[data-timeline-item][data-variant="zoom"]');
	await seekToFraction(page, 0.2);
	await page.keyboard.press("z");
	await expect(zooms).toHaveCount(0);
	await page.keyboard.press("q");
	await expect(zooms).toHaveCount(1);
});
