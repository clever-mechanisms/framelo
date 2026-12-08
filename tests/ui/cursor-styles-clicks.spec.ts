import type { CursorTelemetryPoint } from "../../src/lib/scene/model/cursor";
import { openEditor, playheadLabel, seekToFraction, toggleSwitch } from "./support/preview-editor";
import {
	compareShots,
	expectPreviewChange,
	expectPreviewMatch,
	settledShot,
} from "./support/preview-pixels";
import { expect, type Page, test } from "./test";

test.describe.configure({ timeout: 60000 });

/** The cursor glides to the centre, clicks there at 1 s and rests until the end. */
async function openWithCentreClick(page: Page) {
	await openEditor(page, () => {
		const samples: CursorTelemetryPoint[] = [];
		for (let timeMs = 0; timeMs < 1000; timeMs += 50) {
			const progress = timeMs / 1000;
			samples.push({ timeMs, cx: 0.3 + 0.2 * progress, cy: 0.4 + 0.1 * progress });
		}
		samples.push({ timeMs: 1000, cx: 0.5, cy: 0.5, interactionType: "click" });
		for (let timeMs = 1100; timeMs <= 6000; timeMs += 100) {
			samples.push({ timeMs, cx: 0.5, cy: 0.5, cursorType: "arrow" });
		}
		window.electronAPI.getCursorTelemetry = async () => ({ success: true, samples });
	});
	await page.getByRole("radio", { name: "Cursor", exact: true }).click();
}

/** Changed pixels sit around the frame's centre, where the cursor is. */
async function expectChangeAtCursor(page: Page, before: Buffer) {
	const after = await expectPreviewChange(page, before, 0.0002);
	const { columns } = await compareShots(page, before, after);
	expect(columns.every((column) => column >= 0.3 && column <= 0.7)).toBe(true);
	return after;
}

test("every cursor style draws a different cursor at the same spot", async ({ page }) => {
	await openWithCentreClick(page);
	const aside = page.locator("aside");
	const styles = aside.getByRole("grid", { name: "Cursor style", exact: true });
	await seekToFraction(page, 0.5);
	let previous = await settledShot(page);
	await aside.getByRole("button", { name: "More styles", exact: true }).click();
	const names = await styles
		.getByRole("row")
		.evaluateAll((rows) =>
			rows
				.filter((row) => row.getAttribute("aria-selected") !== "true")
				.map((row) => row.ariaLabel ?? row.textContent ?? ""),
		);
	expect(names.length).toBeGreaterThanOrEqual(4);
	for (const name of names) {
		await styles.getByRole("row", { name, exact: true }).click();
		previous = await expectChangeAtCursor(page, previous);
	}

	// Hidden, there is no cursor; shown again, it comes back.
	const withCursor = previous;
	await toggleSwitch(page, "Show cursor");
	const hidden = await expectChangeAtCursor(page, withCursor);
	await toggleSwitch(page, "Show cursor");
	await expectChangeAtCursor(page, hidden);
	await expectPreviewMatch(page, withCursor, 0.0002);
});

test("click effects animate around a click, in their own color", async ({ page }) => {
	await openWithCentreClick(page);
	const aside = page.locator("aside");
	const effects = aside.getByRole("grid", { name: "Click effect", exact: true });
	// Just after the click, while an effect would still be animating.
	await seekToFraction(page, 1.3 / 6);
	await expect.poll(() => playheadLabel(page)).toMatch(/^Playhead 0:01\.[2-4]$/);
	const plain = await settledShot(page);
	const drawn: Buffer[] = [];
	for (const name of ["Ripple", "Spotlight", "Echo"]) {
		await effects.getByRole("row", { name, exact: true }).click();
		drawn.push(await expectChangeAtCursor(page, plain));
	}
	// Each effect looks different from the others.
	expect((await compareShots(page, drawn[0], drawn[1])).share).toBeGreaterThan(0);
	expect((await compareShots(page, drawn[1], drawn[2])).share).toBeGreaterThan(0);

	// A bigger effect in another color changes the echo again.
	await aside.getByRole("button", { name: "Fine-tune clicks", exact: true }).click();
	const size = aside.getByRole("slider", { name: "Effect size", exact: true });
	await size.focus();
	await page.keyboard.press("End");
	const bigger = await expectChangeAtCursor(page, drawn[2]);
	await aside.getByRole("listbox").first().getByRole("option").nth(1).click();
	await expectChangeAtCursor(page, bigger);

	// Long after the click there is nothing to animate.
	await effects.getByRole("row", { name: "No effect", exact: true }).click();
	await expectPreviewMatch(page, plain, 0.0002);
});

test("a resting cursor fades out when hide-when-idle is on", async ({ page }) => {
	await openWithCentreClick(page);
	await seekToFraction(page, 0.8);
	const resting = await settledShot(page);
	await toggleSwitch(page, "Hide when idle");
	const hideAfter = page
		.locator("aside")
		.getByRole("slider", { name: "Hide after", exact: true });
	await expect(hideAfter).toBeVisible();
	const faded = await expectChangeAtCursor(page, resting);
	// Pressing down on click and no motion blur leave a resting, hidden cursor hidden.
	await toggleSwitch(page, "Press down on click");
	await toggleSwitch(page, "Motion blur");
	await expectPreviewMatch(page, faded, 0.0002);
	await toggleSwitch(page, "Hide when idle");
	await expect(hideAfter).toHaveCount(0);
	await expectChangeAtCursor(page, faded);
});
