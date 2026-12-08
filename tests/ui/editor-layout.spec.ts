import { installDesktopBridge } from "./bridge";
import { expect, test } from "./test";

test("fine-tune disclosures reveal extra controls and remember each group", async ({ page }) => {
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	const look = page.getByRole("radio", { name: "Look", exact: true });
	await expect(look).toBeChecked({ timeout: 20000 });
	// The old global Advanced switch is gone; each group has its own disclosure.
	await expect(page.getByRole("switch", { name: "Advanced settings" })).toHaveCount(0);
	const paddingPerSide = page.getByRole("button", { name: "Padding per side", exact: true });
	const linkPadding = page.getByRole("switch", { name: "Same padding on all sides" });
	await expect(paddingPerSide).toHaveAttribute("aria-expanded", "false");
	await expect(linkPadding).toBeHidden();
	const blur = page.getByRole("slider", { name: "Blur", exact: true });
	await blur.focus();
	await page.keyboard.press("ArrowRight");
	const value = await blur.inputValue();
	await paddingPerSide.click();
	await expect(linkPadding).toBeVisible();
	await page.getByRole("radio", { name: "Camera", exact: true }).click();
	const shape = page.getByRole("button", { name: "Crop and custom size", exact: true });
	await expect(shape).toHaveAttribute("aria-expanded", "false");
	await expect(page.getByRole("slider", { name: "Height", exact: true })).toBeHidden();
	await shape.click();
	await expect(page.getByRole("slider", { name: "Height", exact: true })).toBeVisible();
	await page.screenshot({
		path: "test-results/editor-webcam-advanced.png",
		animations: "disabled",
	});
	await look.click();
	await expect(paddingPerSide).toHaveAttribute("aria-expanded", "true");
	await expect(linkPadding).toBeVisible();
	await expect(blur).toHaveValue(value);
	await paddingPerSide.click();
	await expect(linkPadding).toBeHidden();
	await expect(blur).toHaveValue(value);
	await page.getByRole("row", { name: "Color", exact: true }).click();
	await page.getByRole("button", { name: "Custom color", exact: true }).click();
	await page.getByRole("textbox", { name: "Hex color", exact: true }).fill("#27AE60");
	await page.keyboard.press("Tab");
	await expect(page.getByRole("textbox", { name: "Hex color", exact: true })).toHaveValue(
		"#27AE60",
	);
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Custom color", exact: true }).click();
	await expect(page.getByRole("textbox", { name: "Hex color", exact: true })).toHaveValue(
		"#27AE60",
	);
	await page.screenshot({ path: "test-results/editor-color-picker.png", animations: "disabled" });
});

test("header breadcrumb fits long names, native chrome and compact windows", async ({ page }) => {
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("button", { name: "Rename project" })).toBeVisible({
		timeout: 20000,
	});
	await page.getByRole("button", { name: "Rename project" }).click();
	await page
		.getByRole("textbox", { name: "Project name" })
		.fill("A very long project title that should truncate and never cover the toolbar");
	// Validate the editing state as well as the display state.
	for (const width of [1440, 1280, 800]) {
		await page.setViewportSize({ width, height: 800 });
		for (const trafficLightsVisible of [true, false]) {
			await page.evaluate(
				(visible) =>
					window.dispatchEvent(
						new CustomEvent("test-window-chrome", {
							detail: { trafficLightsVisible: visible },
						}),
					),
				trafficLightsVisible,
			);
			await expect(page.locator(".editor-header-start")).toHaveCSS(
				"padding-left",
				trafficLightsVisible ? "76px" : "0px",
			);
			const header = await page.locator(".editor-header").boundingBox();
			const dividers = await page.locator(".editor-header").getByRole("separator").all();
			expect(dividers).toHaveLength(2);
			for (const divider of dividers) {
				const box = await divider.boundingBox();
				expect(box!.height).toBe(20);
				expect(
					Math.abs(box!.y + box!.height / 2 - (header!.y + header!.height / 2)),
				).toBeLessThanOrEqual(1);
			}
			const stage = await page.locator(".editor-preview-stage").boundingBox();
			const frame = await page.locator(".editor-preview-frame").boundingBox();
			expect(
				Math.abs(stage!.x + stage!.width / 2 - frame!.x - frame!.width / 2),
			).toBeLessThan(1);
			expect(
				Math.abs(stage!.y + stage!.height / 2 - frame!.y - frame!.height / 2),
			).toBeLessThan(1);
			const boxes = await Promise.all(
				[".editor-header-start", ".editor-header-title", ".editor-header-end"].map(
					(selector) => page.locator(selector).boundingBox(),
				),
			);
			const [left, center, right] = boxes;
			expect(center!.x).toBeGreaterThan(left!.x);
			expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x);
			expect(center!.x + center!.width).toBeLessThanOrEqual(right!.x);
			const buttons = await page.locator(".editor-playback button").evaluateAll((nodes) =>
				nodes
					.filter((n) => n.getBoundingClientRect().width > 0)
					.map((n) => {
						const r = n.getBoundingClientRect();
						return { x: r.x, y: r.y, right: r.right, bottom: r.bottom };
					}),
			);
			for (let i = 0; i < buttons.length; i++)
				for (let j = i + 1; j < buttons.length; j++) {
					const a = buttons[i],
						b = buttons[j];
					expect(
						a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y,
					).toBe(true);
				}
			await expect(
				page.getByRole("button", { name: "Export", exact: true }),
			).toBeInViewport();
			await expect(page.getByRole("button", { name: "Play", exact: true })).toBeInViewport();
		}
		await page.screenshot({
			path: `test-results/editor-layout-${width}.png`,
			animations: "disabled",
		});
	}
	await page.keyboard.press("Escape");
	await expect(page.getByRole("button", { name: "Rename project" })).toBeVisible();
});

test("header name edits in place and saves on blur without a boxed input", async ({ page }) => {
	await installDesktopBridge(page);
	await page.addInitScript(() => {
		window.electronAPI.saveProjectFileNamed = async (_data, name) => ({
			success: true,
			path: `/projects/${name}.framelo`,
		});
	});
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("button", { name: "Rename project" })).toContainText(
		"Untitled Project",
	);
	await page.getByRole("button", { name: "Rename project" }).click();
	const input = page.getByRole("textbox", { name: "Project name" });
	await expect(input).toHaveCSS("box-shadow", "none");
	await expect(input).toHaveCSS("border-top-width", "0px");
	await input.fill("Launch demo");
	await input.press("Tab");
	await expect(page.getByRole("button", { name: "Rename project" })).toContainText("Launch demo");
	await page.getByRole("button", { name: "Rename project" }).click();
	await input.fill("Discard this");
	await input.press("Escape");
	await expect(page.getByRole("button", { name: "Rename project" })).toContainText("Launch demo");
});

test("new zoom blocks default to 1.8x", async ({ page }) => {
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	await page.getByRole("button", { name: "Add zoom at playhead (Z)", exact: true }).click();
	await page.locator('[data-variant="zoom"] .timeline-block').first().click();
	await expect(page.getByRole("row", { name: "1.8×", exact: true })).toHaveAttribute(
		"aria-selected",
		"true",
	);
});

test("selected items open inside their tab with a breadcrumb back", async ({ page }) => {
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	const zoomTab = page.getByRole("radio", { name: "Zoom", exact: true });
	const cameraTab = page.getByRole("radio", { name: "Camera", exact: true });
	await expect(page.getByRole("radio", { name: "Look", exact: true })).toBeChecked({
		timeout: 20000,
	});
	await page.getByRole("button", { name: "Add zoom at playhead (Z)", exact: true }).click();
	await page.locator('[data-variant="zoom"] .timeline-block').first().click();
	// A zoom opens in the Zoom tab, named and timed in the breadcrumb.
	await expect(zoomTab).toBeChecked();
	const breadcrumb = page.getByRole("navigation", { name: "Inspector breadcrumb" });
	await expect(breadcrumb).toContainText("Zoom 1");
	await expect(page.locator("[data-inspector-item-range]")).toHaveText(
		/^\d+:\d{2}\.\d–\d+:\d{2}\.\d$/,
	);
	await expect(page.getByRole("button", { name: "Delete zoom", exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Back to Zoom", exact: true }).click();
	await expect(page.getByRole("button", { name: "Delete zoom", exact: true })).toHaveCount(0);
	await expect(page.getByRole("grid", { name: "Zoom motion", exact: true })).toBeVisible();
	await expect(zoomTab).toBeChecked();

	// A clip opens inside whichever tab was active.
	await cameraTab.click();
	await page.locator('[data-timeline-item][data-variant="clip"]').click();
	await expect(page.getByRole("button", { name: "Delete clip", exact: true })).toBeVisible();
	await expect(breadcrumb).toContainText("Clip 1");
	await expect(cameraTab).toBeChecked();
	await page.getByRole("button", { name: "Back to Camera", exact: true }).click();
	await expect(page.getByRole("button", { name: "Delete clip", exact: true })).toHaveCount(0);
	await expect(page.getByRole("slider", { name: "Size", exact: true })).toBeVisible();

	// Picking a tab on the rail leaves the selected item.
	await page.locator('[data-variant="zoom"] .timeline-block').first().click();
	await expect(page.getByRole("button", { name: "Delete zoom", exact: true })).toBeVisible();
	await page.getByRole("radio", { name: "Cursor", exact: true }).click();
	await expect(page.getByRole("button", { name: "Delete zoom", exact: true })).toHaveCount(0);
	await expect(page.getByRole("radio", { name: "Cursor", exact: true })).toBeChecked();
});

test("the inspector rail switches to its compact form before the full one would scroll", async ({
	page,
}) => {
	await installDesktopBridge(page);
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("radio", { name: "Keys", exact: true })).toBeVisible({
		timeout: 20000,
	});
	const nav = page.getByRole("navigation", { name: "Editor tools" });
	// Rail heights around both forms (compact 321px, full 457px), including fractional ones.
	for (const height of [330, 400, 400.5, 401, 430, 456.5, 457, 460, 460.5, 461, 480]) {
		const rail = await nav.evaluate((element, height) => {
			element.style.height = `${height}px`;
			element.style.alignSelf = "flex-start";
			const tab = element.querySelector('[role="radio"]') as HTMLElement;
			return {
				overflow: element.scrollHeight - element.clientHeight,
				tabHeight: tab.getBoundingClientRect().height,
			};
		}, height);
		expect(rail.overflow, `rail at ${height}px`).toBeLessThanOrEqual(0);
		expect(rail.tabHeight, `tab at ${height}px`).toBe(height <= 460 ? 43 : 59);
	}
});
