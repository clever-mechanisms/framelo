import { installDesktopBridge } from "./bridge";
import { expect, type Locator, type Page, test } from "./test";

/*
 * Scrollbars stay visible (index.css "Always-visible scrollbars"): every scroll area draws the
 * app's 10px scrollbar while it overflows, instead of macOS overlay scrollbars that only show
 * while scrolling. Panels whose width matters reserve that room, so they never shift.
 */
const SCROLLBAR_PX = 10;

// Headless Chromium hides scrollbars by default; these tests are about the real ones.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });

const metrics = (locator: Locator) =>
	locator.evaluate((element: HTMLElement) => {
		const style = getComputedStyle(element);
		const borders = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
		return {
			scrollbar: element.offsetWidth - element.clientWidth - borders,
			overflows: element.scrollHeight > element.clientHeight,
			clientWidth: element.clientWidth,
			width: element.offsetWidth,
		};
	});

/** The window itself never shows a scrollbar (transparent HUD and countdown windows). */
const windowScrollbar = (page: Page) =>
	page.evaluate(() => window.innerWidth - document.documentElement.clientWidth);

async function openEditor(page: Page) {
	await page.goto("/?windowType=editor");
	await expect(page.getByRole("radio", { name: "Look", exact: true })).toBeChecked({
		timeout: 20000,
	});
}

test("the inspector shows its scrollbar while it overflows and never changes width", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1440, height: 1400 });
	await installDesktopBridge(page);
	await openEditor(page);
	const body = page.locator('[data-inspector-panel="look"] .overflow-y-auto').first();
	const look = await metrics(body);
	expect(look.overflows).toBe(true);
	expect(look.scrollbar).toBe(SCROLLBAR_PX);

	// Zoom fits: nothing to scroll, and the reserved gutter keeps the rows where they were.
	await page.getByRole("radio", { name: "Zoom", exact: true }).click();
	const zoomBody = page.locator("[data-inspector-panel] .overflow-y-auto").first();
	await expect.poll(async () => (await metrics(zoomBody)).overflows).toBe(false);
	expect((await metrics(zoomBody)).clientWidth).toBe(look.clientWidth);
	expect(await windowScrollbar(page)).toBe(0);
});

test("the library and Preferences show a scrollbar only while they overflow", async ({ page }) => {
	await installDesktopBridge(page);
	await page.addInitScript(() => {
		const entries = Array.from({ length: 30 }, (_, index) => ({
			path: `/projects/p${index}.framelo`,
			name: `Project ${index + 1}`,
			updatedAt: 1759000000000 - index * 3600000,
			thumbnailPath: null,
			isCurrent: false,
			isInProjectsDirectory: true,
		}));
		window.electronAPI.listProjectFiles = async () => ({
			success: true,
			projects: [],
			entries,
		});
	});
	await openEditor(page);
	await page.getByRole("button", { name: "Library", exact: true }).click();
	const home = page.getByRole("dialog", { name: "Projects dashboard" });
	await expect(home.getByRole("list", { name: "Your projects" }).locator("li")).toHaveCount(30);
	const main = home.locator("main");
	const library = await metrics(main);
	expect(library.overflows).toBe(true);
	expect(library.scrollbar).toBe(SCROLLBAR_PX);

	// The folder list fits and reserves nothing.
	const folders = home.locator("aside .overflow-y-auto").first();
	expect(await metrics(folders)).toMatchObject({ overflows: false, scrollbar: 0 });

	// A short menu draws no scrollbar.
	await home.getByRole("button", { name: "Sort projects" }).click();
	const sortMenu = page.locator(".dropdown__popover");
	await expect(sortMenu).toBeVisible();
	expect(await metrics(sortMenu)).toMatchObject({ overflows: false, scrollbar: 0 });
	await page.keyboard.press("Escape");

	await home.getByRole("button", { name: "Preferences", exact: true }).click();
	await expect(home.getByRole("region", { name: "General" })).toBeVisible();
	const general = await metrics(main);
	expect(general.overflows).toBe(false);
	await home.getByRole("button", { name: "Keyboard shortcuts", exact: true }).click();
	await expect.poll(async () => (await metrics(main)).overflows).toBe(true);
	const shortcuts = await metrics(main);
	expect(shortcuts.scrollbar).toBe(SCROLLBAR_PX);
	// Same content width with or without overflow: the sections do not jump sideways.
	expect(shortcuts.clientWidth).toBe(general.clientWidth);
});

test("menus and the timeline keep their size when they start to scroll", async ({ page }) => {
	test.setTimeout(90000);
	await page.setViewportSize({ width: 800, height: 1000 });
	await installDesktopBridge(page);
	await openEditor(page);

	const lanes = page.getByTestId("timeline-scroll");
	const before = await metrics(lanes);
	expect(before.overflows).toBe(false);
	const toolbar = page.getByTestId("timeline-toolbar");
	for (let index = 0; index < 4; index++) {
		await toolbar.getByRole("button", { name: "Add layer", exact: true }).click();
		await page.getByRole("menuitem", { name: "Text and shapes", exact: true }).click();
	}
	await expect.poll(async () => (await metrics(lanes)).overflows).toBe(true);
	const after = await metrics(lanes);
	expect(after.scrollbar).toBe(SCROLLBAR_PX);
	expect(after.clientWidth).toBe(before.clientWidth);

	// The minimum window size. The rail's last-resort scroll is only its trailing padding:
	// no scrollbar there.
	await page.setViewportSize({ width: 800, height: 600 });
	const rail = page.getByRole("navigation", { name: "Editor tools" });
	expect((await metrics(rail)).scrollbar).toBe(0);

	// The caption font list overflows its 300px menu here; the menu keeps its width.
	await page.getByRole("radio", { name: "Captions", exact: true }).click();
	await page.locator("aside").getByRole("button", { name: "Default Font", exact: true }).click();
	const fontMenu = page.locator(".select__popover");
	await expect(fontMenu).toBeVisible();
	const short = await metrics(fontMenu);
	expect(short.overflows).toBe(true);
	expect(short.scrollbar).toBe(SCROLLBAR_PX);
	await page.keyboard.press("Escape");
	await page.setViewportSize({ width: 800, height: 1000 });
	await page.locator("aside").getByRole("button", { name: "Default Font", exact: true }).click();
	await expect(fontMenu).toBeVisible();
	const tall = await metrics(fontMenu);
	expect(tall).toMatchObject({ overflows: false, scrollbar: 0, width: short.width });
});

test("recorder menus scroll with a visible scrollbar in a short HUD window", async ({ page }) => {
	await installDesktopBridge(page);
	await page.addInitScript(() => {
		const devices = Array.from({ length: 9 }, (_, index) => ({
			deviceId: `mic-${index}`,
			kind: "audioinput",
			label: `USB Microphone ${index + 1}`,
		}));
		Object.defineProperty(navigator.mediaDevices, "enumerateDevices", {
			value: async () => devices,
		});
	});
	for (const height of [1000, 420]) {
		await page.setViewportSize({ width: 900, height });
		await page.goto("/?windowType=hud-overlay");
		await page.getByRole("button", { name: /^Microphone: / }).click();
		const menu = page.getByRole("dialog");
		await expect(menu.getByRole("button", { name: "USB Microphone 9" })).toBeAttached();
		const result = await metrics(menu);
		expect(result.overflows, `height ${height}`).toBe(height === 420);
		expect(result.scrollbar, `height ${height}`).toBe(height === 420 ? SCROLLBAR_PX : 0);
		expect(await windowScrollbar(page)).toBe(0);
	}
});
