import { installDesktopBridge } from "./bridge";
import { expect, type Locator, test } from "./test";

async function expectButtonsFit(container: Locator) {
	const issues = await container.evaluate((root) => {
		const bounds = root.getBoundingClientRect();
		const buttons = Array.from(root.querySelectorAll("button")).filter(
			(button) => button.getBoundingClientRect().width > 0,
		);
		return buttons.flatMap((button) => {
			const rect = button.getBoundingClientRect();
			return rect.left < bounds.left - 1 ||
				rect.right > bounds.right + 1 ||
				button.scrollWidth > button.clientWidth + 2
				? [button.textContent]
				: [];
		});
	});
	expect(issues).toEqual([]);
}

test("clip filmstrip decodes different source frames and zoom blocks use the available height", async ({
	page,
}) => {
	test.setTimeout(60000);
	await installDesktopBridge(page, "filmstrip.mp4");
	await page.goto("/?windowType=editor");
	const frames = page.getByTestId("clip-filmstrip").locator("img");
	await expect.poll(() => frames.count(), { timeout: 20000 }).toBeGreaterThan(2);
	expect(
		await frames.evaluateAll(
			(images) => new Set(images.map((image) => (image as HTMLImageElement).src)).size,
		),
	).toBeGreaterThan(2);
	await page.getByRole("button", { name: "Add zoom at playhead (Z)", exact: true }).click();
	const zoom = page.locator('[data-timeline-item][data-variant="zoom"] .timeline-block');
	await expect(zoom).toBeVisible();
	// Zoom shares the timeline with the always-present Text and shapes and Audio lanes.
	expect((await zoom.boundingBox())!.height).toBeGreaterThan(24);
	await expect(page.locator(".timeline-axis")).toHaveCount(0);
	await page.screenshot({
		path: "test-results/editor-filmstrip-zoom.png",
		animations: "disabled",
	});
});

test("fine-tune controls, webcam defaults and captions have consistent layouts", async ({
	page,
}) => {
	test.setTimeout(60000);
	await installDesktopBridge(page);

	await page.goto("/?windowType=editor");
	await page.getByRole("radio", { name: "Cursor", exact: true }).click();
	// The cursor's on/off switch sits in the tab header.
	await expect(
		page.locator("aside header").getByRole("switch", { name: "Show cursor", exact: true }),
	).toBeVisible();
	// Movement toggles sit in the group; only the spring physics hide in a Fine-tune.
	await expect(
		page.getByRole("switch", { name: "Return to start position at the end", exact: true }),
	).toBeVisible();
	await expect(page.getByRole("slider", { name: "Stiffness", exact: true })).toBeHidden();
	await page.getByRole("button", { name: "Fine-tune physics", exact: true }).click();
	await expect(page.getByRole("slider", { name: "Stiffness", exact: true })).toBeVisible();
	await page.getByRole("radio", { name: "Camera", exact: true }).click();
	// Mirror and zoom behavior sit in Position; exact roundness waits in the size fine-tune.
	await expect(page.getByRole("switch", { name: "Mirror", exact: true })).toBeVisible();
	await expect(
		page.getByRole("switch", { name: "Shrink while zoomed in", exact: true }),
	).toBeVisible();
	await expect(page.getByRole("slider", { name: "Roundness", exact: true })).toBeHidden();
	await expect(
		page.getByRole("grid", { name: "Shape" }).getByRole("row", { name: "Circle" }),
	).toHaveAttribute("aria-selected", "true");
	await page.evaluate(() => {
		window.electronAPI.openVideoFilePicker = async () => ({
			success: true,
			path: `${location.origin}/tests/ui/fixtures/preview.mp4`,
		});
	});
	await page.getByRole("button", { name: "Upload footage", exact: true }).click();
	const replace = page.getByRole("button", { name: "Replace footage", exact: true });
	const remove = page.getByRole("button", { name: "Remove footage", exact: true });
	await remove.scrollIntoViewIfNeeded();
	const first = await replace.boundingBox();
	const second = await remove.boundingBox();
	expect(first!.y + first!.height + 4).toBeLessThanOrEqual(second!.y);
	await expectButtonsFit(page.locator("aside"));
	await page.screenshot({
		path: "test-results/editor-webcam-footage.png",
		animations: "disabled",
	});
	await page.getByRole("radio", { name: "Captions", exact: true }).click();
	await expect(page.getByRole("button", { name: "Select Model", exact: true })).toHaveCount(0);
	await expect(
		page.getByRole("button", { name: "Choose model file…", exact: true }),
	).toBeHidden();
	// Adding captions by hand is a timeline behavior, so it stays out of the layout fine-tune.
	await expect(page.getByRole("switch", { name: "Hover to add on timeline" })).toBeVisible();
	const language = await page
		.locator("aside")
		.getByText("Language", { exact: true })
		.boundingBox();
	const animation = await page
		.locator("aside")
		.getByText("Animation", { exact: true })
		.boundingBox();
	expect(animation!.y).toBeGreaterThan(language!.y);
	await expectButtonsFit(page.locator("aside"));
	await page.screenshot({
		path: "test-results/editor-captions-basic.png",
		animations: "disabled",
	});
	await page.getByRole("button", { name: "Speech model", exact: true }).click();
	await expect(
		page.getByRole("button", { name: "Choose model file…", exact: true }),
	).toBeVisible();
});

test("populated project and preset popovers fit long names and dismiss outside", async ({
	page,
}) => {
	test.setTimeout(60000);
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("button", { name: "Library", exact: true })).toBeVisible();
	await page.evaluate(() => {
		window.electronAPI.listProjectFiles = async () => ({
			success: true,
			projects: [],
			entries: Array.from({ length: 5 }, (_, i) => ({
				path: `/projects/${i}.framelo`,
				name: `A very long project name with many words ${i}`,
				updatedAt: Date.now(),
				thumbnailPath: null,
				isCurrent: i === 0,
				isInProjectsDirectory: true,
			})),
		});
	});
	await page.getByRole("button", { name: "Library", exact: true }).click();
	const projects = page.getByRole("dialog", { name: "Projects dashboard", exact: true });
	await expect(
		projects.getByRole("list", { name: "Your projects" }).locator("li > button"),
	).toHaveCount(5);
	await expectButtonsFit(projects);
	await page.screenshot({
		path: "test-results/editor-projects-populated.png",
		animations: "disabled",
	});
	// The dashboard fills the window; Escape returns to the editor.
	await page.keyboard.press("Escape");
	await expect(projects).toHaveCount(0);
	// Saved looks live in the Look tab; a long name wraps in its card and keeps its delete button.
	await page.getByRole("button", { name: "Save current", exact: true }).click();
	const saveLook = page.getByRole("dialog", { name: "Save current look", exact: true });
	await saveLook
		.getByRole("textbox", { name: "Look name" })
		.fill("A very long saved look name that must not push its delete button out");
	await saveLook.getByRole("button", { name: "Save", exact: true }).click();
	await expect(saveLook).toHaveCount(0);
	const looks = page.getByRole("group", { name: "Saved looks", exact: true });
	await expect(
		looks.getByRole("button", { name: /^A very long saved look name/ }),
	).toHaveAttribute("aria-pressed", "true");
	await expect(looks.getByRole("button", { name: /Delete look/ })).toBeAttached();
	await expectButtonsFit(looks);
	await page.screenshot({
		path: "test-results/editor-looks-populated.png",
		animations: "disabled",
	});
	await page.getByRole("button", { name: "Export", exact: true }).click();
	const exportSheet = page.getByRole("dialog", { name: "Export", exact: true });
	await expect(exportSheet.getByRole("grid", { name: "Resolution", exact: true })).toBeVisible();
	await expectButtonsFit(exportSheet);
	// The sheet is centered; click the backdrop beside it.
	await page.mouse.click(1380, 500);
	await expect(exportSheet).toHaveCount(0);
	await page.getByRole("radio", { name: "Look", exact: true }).click();
	await page.getByRole("button", { name: "Crop recording…", exact: true }).click();
	await expect(page.getByRole("dialog", { name: "Crop recording" })).toBeVisible();
	await page.mouse.click(20, 300);
	await expect(page.getByRole("dialog", { name: "Crop recording" })).toHaveCount(0);
});
