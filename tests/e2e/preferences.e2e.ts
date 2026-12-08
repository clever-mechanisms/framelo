import { dismissPermissionsOnboarding, expect, type Page, test } from "./fixtures";

function appearanceGrid(editor: Page) {
	return editor
		.getByRole("dialog", { name: "Projects dashboard" })
		.getByRole("grid", { name: "Appearance" });
}

async function openPreferences(editor: Page) {
	await editor
		.getByRole("dialog", { name: "Projects dashboard" })
		.getByRole("button", { name: "Preferences", exact: true })
		.click();
}

test("the appearance picked in Preferences sticks across a relaunch", async ({ launch }) => {
	let app = await launch();
	let editor = await app.window("editor");
	await dismissPermissionsOnboarding(editor);

	// Pick the opposite of the Mac's own appearance, so the result can't come from "System".
	const systemIsDark = await editor.evaluate(
		() => matchMedia("(prefers-color-scheme: dark)").matches,
	);
	const picked = systemIsDark ? "Light" : "Dark";
	const theme = picked.toLowerCase();

	await openPreferences(editor);
	await expect(appearanceGrid(editor).getByRole("row", { name: "System" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await appearanceGrid(editor).getByRole("row", { name: picked }).click();
	await expect(appearanceGrid(editor).getByRole("row", { name: picked })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(editor.locator("html")).toHaveClass(systemIsDark ? /^(?!.*\bdark\b)/ : /\bdark\b/);

	await app.close();
	app = await launch();
	editor = await app.window("editor");

	// The editor starts in that appearance (its boot shell too), and Preferences still shows it.
	await expect(editor.locator("html")).toHaveAttribute("data-theme", theme);
	await expect(editor.locator("html")).toHaveClass(systemIsDark ? /^(?!.*\bdark\b)/ : /\bdark\b/);
	await dismissPermissionsOnboarding(editor);
	await openPreferences(editor);
	await expect(appearanceGrid(editor).getByRole("row", { name: picked })).toHaveAttribute(
		"aria-selected",
		"true",
	);
});
