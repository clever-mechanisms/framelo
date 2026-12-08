import { readFileSync } from "node:fs";
import { openEditor } from "./support/preview-editor";
import {
	compareShots,
	expectPreviewChange,
	expectPreviewMatch,
	settledShot,
} from "./support/preview-pixels";
import { expect, test } from "./test";

test.describe.configure({ timeout: 60000 });

test("color presets, strength, grain and fine-tuning re-grade the preview", async ({ page }) => {
	await openEditor(page);
	const aside = page.locator("aside");
	const presets = aside.getByRole("group", { name: "Color presets" });
	await expect(aside.getByText("Original colors, no grade applied.")).toBeVisible();
	const original = await settledShot(page);

	await presets.getByRole("button", { name: "Cinematic", exact: true }).click();
	await expect(presets.getByRole("button", { name: "Cinematic" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	const cinematic = await expectPreviewChange(page, original);
	await presets.getByRole("button", { name: "Noir", exact: true }).click();
	const noir = await expectPreviewChange(page, cinematic, 0.02);

	// No strength means no grade at all: the preview is the original again.
	const strength = aside.getByRole("slider", { name: "Strength", exact: true });
	await strength.focus();
	await page.keyboard.press("Home");
	await expect(strength).toHaveValue("0");
	await expectPreviewMatch(page, original);
	await page.keyboard.press("End");
	await expectPreviewMatch(page, noir);

	// Grain adds noise on top of the grade.
	const grain = aside.getByRole("slider", { name: "Grain", exact: true });
	await grain.focus();
	await page.keyboard.press("End");
	await expectPreviewChange(page, noir);

	// Back to None (with grain still on), then a fine-tuned color makes its own grade.
	await presets.getByRole("button", { name: "None", exact: true }).click();
	await grain.focus();
	await page.keyboard.press("Home");
	await expectPreviewMatch(page, original);
	await aside.getByRole("button", { name: "Fine-tune colors", exact: true }).click();
	const fineTune = aside.getByRole("group", { name: "Fine-tune colors" });
	const firstSlider = fineTune.getByRole("slider").first();
	await firstSlider.focus();
	await page.keyboard.press("End");
	await expectPreviewChange(page, original);
	await expect(presets.getByRole("button", { name: "None", exact: true })).toHaveAttribute(
		"aria-pressed",
		"false",
	);
});

test("each window frame style draws its own frame around the recording", async ({ page }) => {
	await openEditor(page);
	const aside = page.locator("aside");
	const styles = aside.getByRole("grid", { name: "Frame style" });
	const stage = page.locator("[data-preview-overlay]").locator("..");
	await expect(aside.getByText("Shows the recording as it is.")).toBeVisible();
	const none = await settledShot(page, stage);
	const seen = [none];
	for (const name of ["macOS", "Windows", "Browser", "MacBook"]) {
		await styles.getByRole("row", { name, exact: true }).click();
		await expect(styles.getByRole("row", { name, exact: true })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		const framed = await expectPreviewChange(page, seen.at(-1)!, 0.001, stage);
		// Every style looks different from no frame and from the one before.
		expect((await compareShots(page, none, framed)).share).toBeGreaterThan(0.001);
		seen.push(framed);
	}
	await styles.getByRole("row", { name: "None", exact: true }).click();
	await expectPreviewMatch(page, none, 0.001, stage);
});

test("backgrounds come from gradients, colors and uploads, and reject the wrong files", async ({
	page,
}) => {
	await openEditor(page);
	const aside = page.locator("aside");
	const tabs = aside.getByRole("grid", { name: "Background" });
	const stage = page.locator("[data-preview-overlay]").locator("..");
	const wallpaper = await settledShot(page, stage);

	await tabs.getByRole("row", { name: "Gradient", exact: true }).click();
	await aside.getByRole("button", { name: "Gradient 3", exact: true }).click();
	const gradient = await expectPreviewChange(page, wallpaper, 0.05, stage);
	await tabs.getByRole("row", { name: "Color", exact: true }).click();
	await aside.getByRole("listbox", { name: "Colors" }).getByRole("option").nth(2).click();
	await expectPreviewChange(page, gradient, 0.05, stage);

	// Wallpapers upload as JPEG only.
	await tabs.getByRole("row", { name: "Wallpaper", exact: true }).click();
	const add = aside.getByRole("button", { name: "Add wallpaper", exact: true });
	const upload = async (file: { name: string; mimeType: string; buffer: Buffer }) => {
		const chooser = page.waitForEvent("filechooser");
		await add.click();
		await (await chooser).setFiles(file);
	};
	await upload({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from("png") });
	await expect(page.getByText("Please upload a JPG or JPEG image file.")).toBeVisible();
	await upload({
		name: "photo.jpg",
		mimeType: "image/jpeg",
		buffer: readFileSync(new URL("./fixtures/recording-thumbnail.jpg", import.meta.url)),
	});
	const custom = aside.getByRole("button", { name: "Custom wallpaper 1", exact: true });
	await expect(custom).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByText("Custom image uploaded successfully!")).toBeVisible();
	const uploaded = await expectPreviewChange(page, wallpaper, 0.05, stage);
	// Removing the selected upload falls back to the first wallpaper.
	await aside.getByRole("button", { name: "Remove Custom wallpaper 1", exact: true }).click();
	await expect(custom).toHaveCount(0);
	await expectPreviewChange(page, uploaded, 0.05, stage);

	// A video wallpaper must be a video; a failing picker is reported, a cancelled one is not.
	await tabs.getByRole("row", { name: "Video", exact: true }).click();
	const addVideo = aside.getByRole("button", { name: "Add video wallpaper", exact: true });
	const pickVideo = async (result: "text" | "error" | "cancel") => {
		await page.evaluate((result) => {
			window.electronAPI.openVideoFilePicker = async () => {
				if (result === "error") throw new Error("picker crashed");
				return result === "text"
					? { success: true, path: "/videos/notes.txt" }
					: { success: false, canceled: true };
			};
		}, result);
		await addVideo.click();
	};
	await pickVideo("text");
	await expect(page.getByText("Unsupported format")).toBeVisible();
	await pickVideo("error");
	await expect(page.getByText("Failed to import video background")).toBeVisible();
	await pickVideo("cancel");
	await expect(aside.getByRole("button", { name: /^Remove / })).toHaveCount(0);
});
