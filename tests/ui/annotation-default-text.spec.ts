import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, test } from "./test";

test("a new text annotation starts with text in the app's language", async ({ page }) => {
	await installDesktopBridge(page, "filmstrip.mp4");
	await installDesktopBridgeOverrides(page, () => {
		localStorage.setItem("framelo.locale", "de");
	});
	await page.goto("/?windowType=editor");
	await expect(page.locator('[data-variant="clip"]').locator("img").first()).toBeVisible({
		timeout: 20000,
	});

	await page
		.locator('[data-timeline-track-header^="row-annotation"]')
		.getByRole("button")
		.first()
		.click();
	const annotation = page.locator('[data-variant="annotation"]');
	await expect(annotation).toHaveCount(1);
	await expect(annotation).toContainText("Text eingeben...");
	await expect(annotation).not.toContainText("Enter text");
	await expect(page.getByRole("textbox", { name: "Textinhalt" })).toHaveValue("Text eingeben...");
});
