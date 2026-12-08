import { readFileSync } from "node:fs";
import { SUPPORTED_LOCALES } from "../../src/i18n/config";
import { installDesktopBridge } from "./bridge";
import { expect, type Page, test } from "./test";

const LOCALES = SUPPORTED_LOCALES;

/** The localized name of the Pop animation, which the Label preset enters with. */
function popName(locale: string): string {
	const editor = JSON.parse(
		readFileSync(
			new URL(`../../src/i18n/locales/${locale}/editor.json`, import.meta.url),
			"utf8",
		),
	);
	return editor.annotations.textFx.animations.pop;
}

async function openTextAnnotation(page: Page, locale = "en") {
	await installDesktopBridge(page, "filmstrip.mp4");
	await page.addInitScript((loc) => localStorage.setItem("framelo.locale", loc), locale);
	await page.goto("/?windowType=editor");
	await expect(page.locator('[data-variant="clip"]').locator("img").first()).toBeVisible({
		timeout: 20000,
	});
	await page
		.locator('[data-timeline-track-header^="row-annotation"]')
		.getByRole("button")
		.first()
		.click();
	await expect(page.locator("[data-text-presets]")).toBeVisible();
}

test("animated text re-lays out while its box is being resized", async ({ page }) => {
	await openTextAnnotation(page);
	await page.locator('[data-text-preset="label"]').click();
	const canvas = page.locator("[data-animated-text]");
	await expect(canvas).toHaveCount(1);
	const canvasWidth = () => canvas.evaluate((element) => (element as HTMLCanvasElement).width);
	const startWidth = await canvasWidth();

	const box = await page.locator("[data-annotation-id]").first().boundingBox();
	if (!box) throw new Error("annotation box not visible");
	const handle = { x: box.x + box.width - 2, y: box.y + box.height - 2 };
	await page.mouse.move(handle.x, handle.y);
	await page.mouse.down();
	await page.mouse.move(handle.x + 40, handle.y + 10, { steps: 4 });
	await page.mouse.move(handle.x + 120, handle.y + 30, { steps: 4 });
	// Mid-drag, before the size is stored: the canvas already follows the box.
	await expect.poll(canvasWidth).toBeGreaterThan(startWidth);
	await page.mouse.up();
	const droppedWidth = await canvasWidth();
	expect(droppedWidth).toBeGreaterThan(startWidth);
});

test("text preset names and animation menus fit in every locale", async ({ page }) => {
	test.setTimeout(240000);
	const problems: string[] = [];
	for (const locale of LOCALES) {
		await openTextAnnotation(page, locale);
		const clipped = await page
			.locator("[data-text-preset] span:not([aria-hidden])")
			.evaluateAll((spans) =>
				spans
					.filter((span) => span.scrollWidth > span.clientWidth + 1)
					.map((span) => span.textContent),
			);
		for (const name of clipped) problems.push(`${locale}: tile "${name}" is truncated`);

		// The In animation menu opens as wide as its trigger.
		await page.locator('[data-text-preset="label"]').click();
		const trigger = page
			.locator(".editor-inspector")
			.locator("button")
			.filter({ hasText: new RegExp(`^${popName(locale)}$`) })
			.first();
		await trigger.click();
		const listbox = page.getByRole("listbox");
		await expect(listbox).toBeVisible();
		// Measure at the final size, not mid enter-animation.
		await page.waitForTimeout(400);
		const [triggerBox, listBox] = await Promise.all([
			trigger.boundingBox(),
			listbox.boundingBox(),
		]);
		if (triggerBox && listBox && listBox.width > triggerBox.width + 1)
			problems.push(
				`${locale}: animation menu ${Math.round(listBox.width)}px > trigger ${Math.round(triggerBox.width)}px`,
			);
		await page.keyboard.press("Escape");
	}
	expect(problems).toEqual([]);
});
