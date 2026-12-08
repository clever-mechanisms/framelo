import { readFileSync } from "node:fs";
import { openEditor } from "./support/preview-editor";
import { expect, test } from "./test";

/** The Look tab's name in `locale`, from the app's own translations. */
function lookTab(locale: string): string {
	const settings = JSON.parse(
		readFileSync(
			new URL(`../../src/i18n/locales/${locale}/settings.json`, import.meta.url),
			"utf8",
		),
	);
	return settings.sections.look;
}

// The system language picks the app's language: exact, any case, script subtags, language
// only, and English for languages the app doesn't speak.
for (const [systemLocale, appLocale] of [
	["de-DE", "de"],
	["pt-br", "pt-BR"],
	["zh-Hant-TW", "zh-TW"],
	["zh-Hans-CN", "zh-CN"],
	["fr-CA", "fr"],
	["sw-KE", "en"],
] as const) {
	test.describe(`with the system in ${systemLocale}`, () => {
		test.use({ locale: systemLocale });

		test(`the editor opens in ${appLocale}`, async ({ page }) => {
			await openEditor(page);
			await expect(page.locator("html")).toHaveAttribute("lang", appLocale);
			await expect(
				page.getByRole("radio", { name: lookTab(appLocale), exact: true }),
			).toBeVisible();
		});
	});
}

test.describe("with the system in German", () => {
	test.use({ locale: "de-DE" });

	test("Preferences switches the language and the choice outlives the system's", async ({
		page,
	}) => {
		await openEditor(page);
		await expect(page.locator("html")).toHaveAttribute("lang", "de");
		await page.keyboard.press("Meta+Comma");
		await page.getByRole("button", { name: "Deutsch Sprache", exact: true }).click();
		await page.getByRole("option", { name: "English", exact: true }).click();
		await expect(page.locator("html")).toHaveAttribute("lang", "en");
		await expect(
			page.getByRole("button", { name: "English Language", exact: true }),
		).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem("framelo.locale"))).toBe("en");
	});
});
