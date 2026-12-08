import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, test } from "./test";

test("editor uses skeletons until media opens", async ({ page }) => {
	test.setTimeout(60000);
	let release!: () => void;
	let releaseMedia!: () => void;
	const mediaPending = new Promise<void>((resolve) => {
		releaseMedia = resolve;
	});
	await page.route("**/tests/ui/fixtures/preview.mp4", async (route) => {
		await mediaPending;
		await route.continue();
	});
	const pending = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.exposeFunction("waitForTestMedia", () => pending);
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(page, () => {
		window.electronAPI.getCurrentVideoPath = async () => {
			await (
				window as unknown as { waitForTestMedia: () => Promise<void> }
			).waitForTestMedia();
			return { success: true, path: `${location.origin}/tests/ui/fixtures/preview.mp4` };
		};
	});
	await page.goto("/?windowType=editor");
	const loading = page.getByRole("status", { name: "Loading editor" });
	await expect(loading).toBeVisible({ timeout: 20000 });
	await expect(loading.locator(".skeleton").first()).toBeVisible();
	await page.screenshot({ path: "test-results/editor-skeleton.png", animations: "disabled" });
	release();
	await expect(loading).toHaveCount(0);
	await expect(page.getByLabel("Loading preview", { exact: true })).toBeVisible();
	releaseMedia();
	await expect(page.getByLabel("Loading preview", { exact: true })).toHaveCount(0, {
		timeout: 20000,
	});
	await expect(page.locator('[data-variant="clip"]')).toBeVisible();
});

test("filmstrips have persistent handles, conditional speed badges and centered navigation", async ({
	page,
}) => {
	test.setTimeout(90000);
	await installDesktopBridge(page, "filmstrip.mp4");
	await page.goto("/?windowType=editor");
	const clip = page.locator('[data-timeline-item][data-variant="clip"]');
	await expect(clip.locator("img").first()).toBeVisible({ timeout: 20000 });
	await expect(clip).toHaveText("");
	await page.mouse.move(1000, 300);
	for (const side of ["left", "right"]) {
		await expect(clip.getByTitle(`Resize ${side}`)).toHaveCSS("opacity", "1");
		await expect(clip.getByTitle(`Resize ${side}`)).toHaveCSS(
			"background-color",
			"rgba(0, 0, 0, 0.5)",
		);
	}
	await page.getByRole("button", { name: "Add zoom at playhead (Z)", exact: true }).click();
	const zoom = page.locator('[data-variant="zoom"] .timeline-block');
	await expect(zoom).toBeVisible();
	const clipHeight = (await clip.locator(".timeline-block").boundingBox())!.height;
	const zoomHeight = (await zoom.boundingBox())!.height;
	// The zoom lane is a single lane next to the always-present Text and shapes and Audio lanes.
	expect(zoomHeight).toBeGreaterThan(20);
	expect(zoomHeight).toBeLessThan(clipHeight * 0.6);
	const zoomStyle = () =>
		zoom.evaluate((node) => {
			const style = getComputedStyle(node);
			return { fill: style.backgroundColor, ring: style.boxShadow };
		});
	// A new zoom is selected, and selection shows on the block: the shared ring and a deeper fill.
	const selected = await zoomStyle();
	expect(selected.ring).not.toBe("none");
	await page.getByRole("button", { name: "Back to Zoom", exact: true }).click();
	await page.mouse.move(1000, 300);
	await expect.poll(async () => (await zoomStyle()).ring).toBe("none");
	expect((await zoomStyle()).fill).not.toBe(selected.fill);
	for (const width of [1440, 1250, 800]) {
		await page.setViewportSize({ width, height: 800 });
		await expect(clip.locator("img").first()).toBeVisible({ timeout: 20000 });
		await page.evaluate(
			(dark) => document.documentElement.classList.toggle("dark", dark),
			width === 1250,
		);
		const panel = (await page.locator("aside").boundingBox())!;
		const nav = page.getByRole("navigation", { name: "Editor tools" });
		for (const control of await nav.locator('button, [role="radio"]').all()) {
			const box = (await control.boundingBox())!;
			expect(Math.abs(box.x + box.width / 2 - panel.x / 2)).toBeLessThan(1);
		}
		await page.screenshot({
			path: `test-results/clip-rail-${width}.png`,
			animations: "disabled",
		});
	}
	await clip.click();
	const speed = page.getByRole("slider", { name: "Speed", exact: true });
	await speed.focus();
	await page.keyboard.press("ArrowRight");
	await expect(clip).toHaveText("1.25x");
	await page.keyboard.press("ArrowLeft");
	await expect(clip).toHaveText("");
});
