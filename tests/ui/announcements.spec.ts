import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, type Page, test } from "./test";

type Feed = { settings?: Record<string, unknown>; announcements: Record<string, unknown>[] };

/** Opens the editor with `feed` as the remote announcement feed. */
async function openEditorWithFeed(page: Page, feed: Feed, linkError?: string) {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(
		page,
		({ feed, linkError }: { feed: Feed; linkError?: string }) => {
			// Main's settings store, kept across reloads like the real one.
			const settingKey = (key: string) => `test-setting:${key}`;
			Object.assign(window.electronAPI, {
				getAppSetting: (key: string) =>
					key === "framelo.onboarding.v1.seen"
						? true
						: JSON.parse(localStorage.getItem(settingKey(key)) ?? "null"),
				setAppSetting: (key: string, value: unknown) => {
					localStorage.setItem(settingKey(key), JSON.stringify(value));
					return true;
				},
				getAnnouncements: async () => feed,
				openExternalUrl: async (url: string) => {
					document.documentElement.dataset.openedUrl = url;
					return linkError ? { success: false, error: linkError } : { success: true };
				},
			});
		},
		{ feed, linkError },
	);
	await page.goto("/?windowType=editor");
}

const popup = (id: string, extra: Record<string, unknown> = {}) => ({
	id,
	title: `What's new ${id}`,
	body: `Details about ${id}.`,
	audience: "editor",
	...extra,
});

test("a set of announcements pages with arrows and dots, and its link closes the popup", async ({
	page,
}) => {
	await openEditorWithFeed(page, {
		announcements: [
			popup("one", {
				mediaMode: "cover",
				media: {
					type: "image",
					url: "/tests/ui/fixtures/recording-thumbnail.jpg",
					alt: "Cover",
				},
				action: { label: "Read more", url: "https://framelo.example/one" },
			}),
			popup("two", { media: { type: "video", url: "/tests/ui/fixtures/preview.mp4" } }),
			popup("three", { media: { type: "image", url: "/tests/ui/fixtures/missing.png" } }),
		],
	});
	const dialog = page.getByRole("dialog", { name: "What's new one" });
	await expect(dialog.getByRole("img", { name: "Cover" })).toBeVisible();
	await dialog.getByRole("button", { name: "Previous announcement" }).click();
	const third = page.getByRole("dialog", { name: "What's new three" });
	// A cover that fails to load falls back to the banner illustration.
	await expect(third.getByRole("img")).toHaveCount(0);
	await third.getByRole("button", { name: "Next announcement" }).click();
	await page.getByRole("button", { name: "Show announcement 2" }).click();
	const second = page.getByRole("dialog", { name: "What's new two" });
	// Video media never autoplays; it waits behind its controls.
	await expect(second.locator("video")).toHaveJSProperty("paused", true);
	await second.getByRole("button", { name: "Next announcement" }).click();
	await page.getByRole("button", { name: "Next announcement" }).click();

	await dialog.getByRole("button", { name: "Read more" }).click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-opened-url",
		"https://framelo.example/one",
	);
	// The link dismissed that one; the next shows.
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole("dialog", { name: /^What's new / })).toBeVisible();
});

test("a link that can't open says so and keeps the announcement", async ({ page }) => {
	await openEditorWithFeed(
		page,
		{
			announcements: [
				popup("solo", { action: { label: "Open", url: "https://framelo.example" } }),
			],
		},
		"No browser is available",
	);
	const dialog = page.getByRole("dialog", { name: "What's new solo" });
	await dialog.getByRole("button", { name: "Open", exact: true }).click();
	await expect(page.getByText("No browser is available")).toBeVisible();
	await expect(dialog).toBeVisible();
	await dialog.getByRole("button", { name: "Dismiss" }).click();
	await expect(dialog).toHaveCount(0);
	await page.reload();
	await expect(page.getByRole("button", { name: "Project menu" })).toBeVisible();
	await expect(dialog).toHaveCount(0);
});

test("an announcement without close, dismiss or arrows only hides for this session", async ({
	page,
}) => {
	const controls = { close: false, dismiss: false, navigation: false, action: false };
	await openEditorWithFeed(page, {
		announcements: [
			popup("pinned", {
				controls,
				action: { label: "Open", url: "https://framelo.example" },
			}),
			popup("other", { controls }),
		],
	});
	const dialog = page.getByRole("dialog", { name: "What's new pinned" });
	await expect(dialog).toBeVisible();
	for (const name of ["Dismiss", "Close", "Open", "Previous announcement", "Next announcement"])
		await expect(dialog.getByRole("button", { name, exact: true })).toHaveCount(0);
	await expect(dialog.getByRole("button", { name: /^Show announcement / })).toHaveCount(2);
	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);
	// Not dismissed: it comes back next time.
	await page.reload();
	await expect(page.getByRole("dialog", { name: "What's new pinned" })).toBeVisible();
});

test("the feed shows what this version, date and audience allow, highest priority first", async ({
	page,
}) => {
	await page.addInitScript(() =>
		localStorage.setItem(
			"test-setting:announcementImpressionCounts",
			JSON.stringify({ "seen-enough": 2 }),
		),
	);
	await openEditorWithFeed(page, {
		settings: { aspectRatio: "16:9" },
		announcements: [
			popup("low", { priority: 1, audience: "all" }),
			popup("high", {
				priority: 50,
				// Only https links survive; the media's unsafe URL is dropped too.
				action: { label: "Insecure", url: "http://framelo.example" },
				media: { type: "image", url: "javascript:alert(1)" },
			}),
			popup("future", { startsAt: "2999-01-01T00:00:00Z" }),
			popup("expired", { endsAt: "2000-01-01T00:00:00Z" }),
			popup("too-new", { minVersion: "0.2.0" }),
			popup("too-old", { maxVersion: "v0.0.9" }),
			popup("seen-enough", { maxImpressions: 2 }),
			popup("current", { minVersion: "0.1", maxVersion: "0.1.0-beta", priority: -5 }),
			{ id: "untitled", body: "No title", audience: "editor" },
			popup("toast-only", { presentation: "notification" }),
		],
	});
	const dialog = page.getByRole("dialog", { name: /^What's new / });
	await expect(dialog).toHaveAccessibleName("What's new high");
	await expect(dialog.getByRole("button", { name: /^Show announcement / })).toHaveCount(3);
	await expect(dialog.getByRole("button", { name: "Insecure" })).toHaveCount(0);
	await expect(dialog.getByRole("img")).toHaveCount(0);
	await dialog.getByRole("button", { name: "Next announcement" }).click();
	await expect(dialog).toHaveAccessibleName("What's new low");
	await dialog.getByRole("button", { name: "Next announcement" }).click();
	await expect(dialog).toHaveAccessibleName("What's new current");
	// The popup keeps the feed's 16:9 shape.
	const box = (await dialog.boundingBox())!;
	expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
});

test("notifications and banners show beside the editor and open their inspector tab", async ({
	page,
}) => {
	await openEditorWithFeed(page, {
		announcements: [
			popup("quiet", {
				presentation: "notification",
				controls: { action: false },
				action: { label: "Hidden", section: "look" },
			}),
			popup("tip", {
				presentation: "notification",
				action: { label: "Show cursor settings", section: "cursor" },
			}),
			popup("band", {
				presentation: "banner",
				priority: 10,
				action: { label: "Read the post", url: "https://framelo.example/post" },
			}),
			popup("band-2", {
				presentation: "banner",
				controls: { close: false },
				action: { label: "Webcam tips", section: "webcam" },
			}),
		],
	});
	// The latest notification is on top of the stack.
	await expect(page.getByText("What's new tip")).toBeVisible();
	await expect(page.getByText("What's new quiet")).toHaveCount(1);
	await expect(page.getByRole("button", { name: "Hidden" })).toHaveCount(0);
	await page.getByRole("button", { name: "Show cursor settings" }).click();
	await expect(page.getByRole("radio", { name: "Cursor", exact: true })).toBeChecked();

	await expect(page.getByText("What's new band", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Read the post" }).click();
	await expect(page.locator("html")).toHaveAttribute(
		"data-opened-url",
		"https://framelo.example/post",
	);
	// Its link dismissed it; the next banner can't be closed but still links to its tab.
	await expect(page.getByText("What's new band-2", { exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: "Dismiss", exact: true })).toHaveCount(0);
	await page.getByRole("button", { name: "Webcam tips" }).click();
	await expect(page.getByRole("radio", { name: "Camera", exact: true })).toBeChecked();
	await expect(page.getByText("What's new band-2", { exact: true })).toHaveCount(0);
});
