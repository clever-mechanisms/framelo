import {
	addAnnotation,
	dragBy,
	openEditor,
	playheadLabel,
	seekToFraction,
} from "./support/preview-editor";
import { expect, type Locator, type Page, test } from "./test";

// Seeks, reselections and drags, each waiting for the preview: slow on a busy machine.
test.describe.configure({ timeout: 60000 });

async function openBlurMask(page: Page) {
	await openEditor(page);
	const box = await addAnnotation(page);
	const aside = page.locator("aside");
	await aside
		.getByRole("grid", { name: "Annotation type" })
		.getByRole("row", { name: "Blur", exact: true })
		.click();
	return { box, aside, effect: aside.getByRole("grid", { name: "Effect" }) };
}

const keyframeRows = (page: Page) =>
	page.locator("aside").getByRole("button", { name: /^Remove keyframe at / });

/** Seeks (which clears the selection) and selects the mask again in the preview. */
async function seekAndSelect(page: Page, box: Locator, fraction: number, label: string) {
	await seekToFraction(page, fraction);
	await expect.poll(() => playheadLabel(page)).toBe(label);
	await box.click();
	await expect(page.locator("aside").getByRole("heading", { name: "Blur 1" })).toBeVisible();
}

test("a pixelate mask hides what is under it and moves between keyframes", async ({ page }) => {
	const { box, aside, effect } = await openBlurMask(page);
	await effect.getByRole("row", { name: "Pixelate", exact: true }).click();
	await expect(aside.getByText("Hides what is under the box and follows zooms.")).toBeVisible();
	// The renderer draws the mask, so the box itself carries no CSS blur.
	await expect(box.locator('div[style*="backdrop-filter"]')).toHaveCount(0);
	const pixelSize = aside.getByRole("slider", { name: "Pixel size", exact: true });
	const before = Number(await pixelSize.inputValue());
	await pixelSize.focus();
	await page.keyboard.press("ArrowRight");
	await expect(pixelSize).toHaveValue(String(before + 1));
	const softEdge = aside.getByRole("slider", { name: "Soft edge", exact: true });
	await softEdge.focus();
	await page.keyboard.press("End");
	await expect(softEdge).toHaveValue("1");

	// A keyframe at the playhead; moving the box later on records a second one.
	await expect(keyframeRows(page)).toHaveCount(0);
	await aside.getByRole("button", { name: "Add keyframe at playhead", exact: true }).click();
	await expect(aside.getByRole("button", { name: "Remove keyframe at 0.00 s" })).toBeVisible();
	await seekAndSelect(page, box, 0.1, "Playhead 0:00.6");
	const first = (await box.boundingBox())!;
	await dragBy(page, box, 80, 40);
	await expect(aside.getByRole("button", { name: "Remove keyframe at 0.60 s" })).toBeVisible();
	await expect(keyframeRows(page)).toHaveCount(2);
	expect((await box.boundingBox())!.x).toBeGreaterThan(first.x + 40);

	// Resizing at the second keyframe changes that keyframe's size only.
	const moved = (await box.boundingBox())!;
	await dragBy(page, box, 30, 20, { from: { x: moved.width - 2, y: moved.height - 2 } });
	await expect.poll(async () => (await box.boundingBox())!.width).toBeGreaterThan(moved.width);
	await expect(keyframeRows(page)).toHaveCount(2);

	// Back at the first keyframe the box is where and as big as it started.
	await seekAndSelect(page, box, 0, "Playhead 0:00.0");
	await expect
		.poll(async () => Math.round((await box.boundingBox())!.x))
		.toBe(Math.round(first.x));
	expect(Math.round((await box.boundingBox())!.width)).toBe(Math.round(first.width));

	await aside.getByRole("button", { name: "Remove keyframe at 0.00 s" }).click();
	await expect(keyframeRows(page)).toHaveCount(1);
	await aside.getByRole("button", { name: "Clear keyframes", exact: true }).click();
	await expect(keyframeRows(page)).toHaveCount(0);
});

test("a spotlight dims around the box, with a keyframed strength and a fade", async ({ page }) => {
	const { box, aside, effect } = await openBlurMask(page);
	await effect.getByRole("row", { name: "Soft blur", exact: true }).click();
	await expect(aside.getByRole("slider", { name: "Blur amount", exact: true })).toBeVisible();
	await effect.getByRole("row", { name: "Spotlight", exact: true }).click();
	await expect(aside.getByText("Dims everything outside the box.")).toBeVisible();
	await expect(aside.getByRole("slider", { name: "Pixel size", exact: true })).toHaveCount(0);

	const darkness = aside.getByRole("slider", { name: "Darkness", exact: true });
	await darkness.focus();
	await page.keyboard.press("Home");
	await expect(darkness).toHaveValue("0");
	const fade = aside.getByRole("slider", { name: "Fade in and out", exact: true });
	await fade.focus();
	await page.keyboard.press("End");
	await expect(fade).toHaveValue("2000");

	// Without keyframes the strength is one value; with them it is keyed at the playhead.
	const strength = aside.getByRole("slider", { name: "Strength", exact: true });
	await strength.focus();
	await page.keyboard.press("End");
	await expect(strength).toHaveValue("1");
	await aside.getByRole("button", { name: "Add keyframe at playhead", exact: true }).click();
	await seekAndSelect(page, box, 0.1, "Playhead 0:00.6");
	await strength.focus();
	await page.keyboard.press("Home");
	await expect(strength).toHaveValue("0");
	await expect(keyframeRows(page)).toHaveCount(2);
	await seekAndSelect(page, box, 0, "Playhead 0:00.0");
	await expect(strength).toHaveValue("1");

	// Selected from the timeline with the playhead past its end, the mask can't be keyed.
	await seekToFraction(page, 0.5);
	await expect.poll(() => playheadLabel(page)).toBe("Playhead 0:03.0");
	await page.locator('[data-timeline-item][data-variant="annotation"]').click();
	await expect(
		aside.getByText("Move the playhead inside the mask to add a keyframe."),
	).toBeVisible();
	await expect(
		aside.getByRole("button", { name: "Add keyframe at playhead", exact: true }),
	).toBeDisabled();
	// Outside the mask the strength shows (and sets) its value at the mask's start.
	await expect(strength).toHaveValue("1");
	await aside.getByRole("button", { name: "Clear keyframes", exact: true }).click();
	await expect(keyframeRows(page)).toHaveCount(0);
	await strength.focus();
	await page.keyboard.press("ArrowLeft");
	await expect(strength).toHaveValue("0.99");

	// Back to the classic blur drops the mask.
	await effect.getByRole("row", { name: "Classic blur", exact: true }).click();
	await expect(aside.getByRole("button", { name: "None", exact: true })).toBeVisible();
	await expect(aside.getByRole("grid", { name: "Effect" })).toBeVisible();
});
