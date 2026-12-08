import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, type Page, test } from "./test";

type SourceSetup = {
	selected: { id: string; name: string; display_id: string } | "fails";
	pick?: Record<string, unknown> | "throws";
};

/** The recorder bar with `selected` as main's selected source; `selectSource` calls are logged. */
async function openBar(page: Page, setup: SourceSetup) {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(
		page,
		({ selected, pick }: SourceSetup) => {
			Object.assign(window.electronAPI, {
				getSelectedSource: async () => {
					if (selected === "fails") throw new Error("Source store unavailable");
					return selected;
				},
				getSources: async () => [
					{ id: "screen:1:0", name: "Built-in Display", display_id: "1" },
					{ id: "screen:2:0", name: "Studio Display", display_id: "2" },
				],
				selectSource: async (source: { id: string }) => {
					document.documentElement.dataset.selectedSource = source.id;
					return { success: true };
				},
				pickCaptureTarget: async () => {
					if (pick === "throws") throw new Error("Picker crashed");
					return pick ?? { success: false, canceled: true };
				},
			});
		},
		setup,
	);
	await page.goto("/?windowType=hud-overlay");
}

const sourceGroup = (page: Page) => page.getByRole("group", { name: "What to record" });

test("Screen switches from a window to the display that window is on", async ({ page }) => {
	await openBar(page, { selected: { id: "window:9:0", name: "Notes", display_id: "2" } });
	await expect(sourceGroup(page).getByRole("button", { name: "Window: Notes" })).toBeVisible();
	await sourceGroup(page).getByRole("button", { name: "Screen", exact: true }).click();
	await expect(page.locator("html")).toHaveAttribute("data-selected-source", "screen:2:0");
	await expect(
		sourceGroup(page).getByRole("button", { name: "Studio Display", exact: true }),
	).toBeVisible();
});

test("a source that can't be loaded asks to choose again, and the picker reports its outcome", async ({
	page,
}) => {
	await openBar(page, {
		selected: "fails",
		pick: { success: true, source: { id: "area:1", name: "Area" }, message: "Area selected" },
	});
	await expect(page.getByText("Couldn't load what to record. Choose it again.")).toBeVisible();
	await sourceGroup(page).getByRole("button", { name: "Window", exact: true }).click();
	await expect(page.getByText("Area selected")).toBeVisible();
	await expect(sourceGroup(page).getByRole("button", { name: /Area/ })).toBeVisible();
});

test("a picker that fails to open says so", async ({ page }) => {
	await openBar(page, {
		selected: { id: "screen:1:0", name: "Built-in Display", display_id: "1" },
		pick: "throws",
	});
	await sourceGroup(page).getByRole("button", { name: "Window", exact: true }).click();
	await expect(page.getByText("Unable to open the source picker.")).toBeVisible();
});
