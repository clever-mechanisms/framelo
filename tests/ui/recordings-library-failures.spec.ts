import { openEditor } from "./support/preview-editor";
import { expect, type Page, test } from "./test";

test.describe.configure({ timeout: 60000 });

/** What the library's main-process calls do; tests change it while the editor runs. */
type LibraryBehavior = {
	list?: "fail";
	remove?: "fail";
	restore?: "fail";
	import?: "fail" | "hold";
	finalize?: "fail";
	cancel?: "fail";
};

async function openLibrary(page: Page, behavior: LibraryBehavior = {}) {
	await openEditor(
		page,
		(initial: LibraryBehavior) => {
			const fixture = `${location.origin}/tests/ui/fixtures/filmstrip.mp4`;
			const state = { behavior: initial, removed: new Set<string>(), extra: [] as string[] };
			Object.assign(window, { libraryState: state });
			const entry = (name: string, index: number) => ({
				name,
				path: `/recordings/${name}`,
				bytes: 1024 * 1024,
				createdAt: Date.now() - index * 1000,
				url: fixture,
			});
			let releaseImport: ((result: unknown) => void) | null = null;
			let libraryChanged: (() => void) | null = null;
			Object.assign(window.electronAPI, {
				onRecordingLibraryChanged: (callback: () => void) => {
					libraryChanged = callback;
					return () => {
						libraryChanged = null;
					};
				},
				listRecordings: async () => {
					if (state.behavior.list === "fail")
						return { success: false, error: "Disk offline" };
					const names = ["first.mp4", "second.mp4", ...state.extra];
					return {
						success: true,
						value: names.map(entry).filter((item) => !state.removed.has(item.path)),
					};
				},
				setRecordingsRemoved: async (paths: string[], hide: boolean) => {
					if (state.behavior[hide ? "remove" : "restore"] === "fail") {
						return { success: false, error: "Trash unavailable" };
					}
					for (const path of paths) {
						if (hide) state.removed.add(path);
						else state.removed.delete(path);
					}
					return { success: true, value: null };
				},
				getCursorTelemetry: async () => ({
					success: true,
					samples: [0, 500, 1000, 1500, 2000, 2500, 3000].map((timeMs) => ({
						timeMs,
						cx: 0.3,
						cy: 0.3,
						...(timeMs === 2500 ? { interactionType: "click" } : {}),
					})),
				}),
				importRecording: async () => {
					if (state.behavior.import === "fail")
						return { success: false, error: "Disk full" };
					if (state.behavior.import === "hold") {
						return new Promise((resolve) => {
							releaseImport = resolve;
						});
					}
					return {
						success: true,
						value: {
							path: fixture,
							url: fixture,
							sourceStartMs: 2000,
							durationMs: 1000,
							totalDurationMs: 6000,
						},
					};
				},
				cancelRecordingImport: async () => {
					if (state.behavior.cancel === "fail") throw new Error("Helper not responding");
					releaseImport?.({ success: false, error: "Cancelled" });
					return { success: true };
				},
				finishRecordingImport: async () =>
					state.behavior.finalize === "fail"
						? { success: false, error: "" }
						: { success: true, value: null },
			});
			Object.assign(window, {
				announceRecording: (name: string) => {
					state.extra.push(name);
					libraryChanged?.();
				},
			});
		},
		behavior,
	);
	await page.getByRole("button", { name: "Recordings", exact: true }).click();
	return page.getByRole("complementary", { name: "Recordings" });
}

const setBehavior = (page: Page, behavior: LibraryBehavior) =>
	page.evaluate((behavior) => {
		(
			window as unknown as { libraryState: { behavior: LibraryBehavior } }
		).libraryState.behavior = behavior;
	}, behavior);

test("a library that can't load says why, loads on retry and follows new recordings", async ({
	page,
}) => {
	const panel = await openLibrary(page, { list: "fail" });
	await expect(panel.getByRole("alert")).toContainText("Couldn't load recordings");
	await expect(panel.getByRole("alert")).toContainText("Disk offline");
	await setBehavior(page, {});
	await panel.getByRole("button", { name: "Retry", exact: true }).click();
	await expect(panel.getByLabel("Select first.mp4")).toBeVisible();
	await expect(panel.getByText("2 recordings", { exact: true })).toBeVisible();
	// A recording finished on the after-recording card shows up without reopening.
	await page.evaluate(() =>
		(window as unknown as { announceRecording: (name: string) => void }).announceRecording(
			"third.mp4",
		),
	);
	await expect(panel.getByLabel("Select third.mp4")).toBeVisible();
	await expect(panel.getByText("3 recordings", { exact: true })).toBeVisible();
	// No search match has its own message.
	await panel.getByRole("searchbox", { name: "Search recordings" }).fill("nothing");
	await expect(panel.getByText("No matching recordings")).toBeVisible();
	// Escape clears the search first, then closes the panel.
	await page.keyboard.press("Escape");
	await expect(panel.getByRole("searchbox", { name: "Search recordings" })).toHaveValue("");
	await page.keyboard.press("Escape");
	await expect(panel).toHaveCount(0);
});

test("removing and restoring that fail are reported and change nothing", async ({ page }) => {
	const panel = await openLibrary(page, { remove: "fail", restore: "fail" });
	const first = panel.getByLabel("Select first.mp4");
	await panel
		.locator('[data-recording-path="/recordings/first.mp4"] [data-slot="checkbox-control"]')
		.click();
	await expect(first).toBeChecked();
	await expect(panel.getByText("1 selected", { exact: true })).toBeVisible();
	// Delete trashes the selection from the keyboard, even with the checkbox focused.
	await page.keyboard.press("Delete");
	await expect(page.getByText(/Could not remove videos: .*Trash unavailable/)).toBeVisible();
	await expect(first).toBeVisible();

	await setBehavior(page, { restore: "fail" });
	// The busy list dropped focus; clicking in the panel brings it back.
	await panel.getByText("1 selected", { exact: true }).click();
	await page.keyboard.press("Backspace");
	await expect(first).toHaveCount(0);
	await page.keyboard.press("Meta+z");
	await expect(page.getByText(/Could not restore videos: .*Trash unavailable/)).toBeVisible();
	await expect(first).toHaveCount(0);
	await setBehavior(page, {});
	await page.keyboard.press("Meta+z");
	await expect(first).toBeVisible();
});

const clips = (page: Page) => page.locator('[data-variant="clip"]');

test("imports that fail are reported and leave the timeline as it was", async ({ page }) => {
	const panel = await openLibrary(page, { import: "fail" });
	const add = panel.getByRole("button", { name: "Add first.mp4 to timeline", exact: true });
	await add.click();
	await expect(page.getByText(/Could not add video: .*Disk full/)).toBeVisible();
	await expect(clips(page)).toHaveCount(1);

	await setBehavior(page, { finalize: "fail" });
	await add.click();
	await expect(page.getByText(/Could not finalize imported media/)).toBeVisible();
	await expect(clips(page)).toHaveCount(1);
});

test("an import can be cancelled, and a cancel that fails is reported", async ({ page }) => {
	const panel = await openLibrary(page, { import: "hold" });
	const add = panel.getByRole("button", { name: "Add first.mp4 to timeline", exact: true });
	const overlay = page.getByText("Adding video…");
	const cancel = page.getByRole("button", { name: "Cancel", exact: true });
	await add.click();
	await expect(overlay).toBeVisible();
	await cancel.click();
	await expect(overlay).toHaveCount(0);
	await expect(clips(page)).toHaveCount(1);
	await expect(page.getByText(/Could not add video/)).toHaveCount(0);

	await setBehavior(page, { import: "hold", cancel: "fail" });
	await add.click();
	await expect(overlay).toBeVisible();
	await cancel.click();
	await expect(
		page.getByText(/Could not stop import processing: .*Helper not responding/),
	).toBeVisible();
	// Still stopping: the button stays off until the import settles.
	await expect(cancel).toBeDisabled();
});

test("a recording added from the library brings zooms where it was clicked", async ({ page }) => {
	const panel = await openLibrary(page);
	const zooms = page.locator('[data-timeline-item][data-variant="zoom"]');
	await expect(zooms).toHaveCount(0);
	await panel.locator('[data-recording-path="/recordings/second.mp4"]').dblclick();
	await expect(page.getByText("Video added to timeline")).toBeVisible();
	await expect(clips(page)).toHaveCount(2);
	await expect.poll(() => zooms.count()).toBeGreaterThan(0);
});
