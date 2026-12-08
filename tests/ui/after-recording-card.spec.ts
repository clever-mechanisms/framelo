import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { expect, type Page, test } from "./test";

type CardSetup = {
	mediaUrl: string | null;
	/** Action results main answers; `"throw"` makes the IPC call reject. */
	results?: Record<string, { success: boolean; error?: string } | "throw">;
};

async function openCard(page: Page, setup: CardSetup) {
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(
		page,
		({ mediaUrl, results = {} }: CardSetup) => {
			const actions: string[] = [];
			Object.assign(window.electronAPI, {
				getAfterRecordingCard: async () => ({
					id: 1,
					fileName: "recording-1700000000000.mp4",
					mediaUrl: mediaUrl && new URL(mediaUrl, location.origin).href,
					bytes: 3 * 1024 * 1024,
				}),
				onAfterRecordingCardChanged: (callback: (payload: unknown) => void) => {
					Object.assign(window, { __pushCard: callback });
					return () => undefined;
				},
				runAfterRecordingCardAction: async (action: string) => {
					actions.push(action);
					document.documentElement.dataset.cardActions = actions.join(",");
					const result = results[action] ?? { success: true };
					if (result === "throw") throw new Error("IPC failed");
					return result;
				},
			});
		},
		setup,
	);
	await page.goto("/?windowType=after-recording-card");
	const card = page.getByLabel("Recording saved", { exact: true });
	await expect(card.getByText("recording-1700000000000.mp4")).toBeVisible();
	return card;
}

const actions = (page: Page) => page.locator("html");

test("the card shows the take, copies, reveals and opens it, and closes on Escape", async ({
	page,
}) => {
	const card = await openCard(page, { mediaUrl: "/tests/ui/fixtures/preview.mp4" });
	// The muted preview's duration joins the size once its metadata loads.
	await expect(card.getByText(/^\d+:\d\d · 3\.0 MB$/)).toBeVisible();
	await card.getByRole("button", { name: "Copy to clipboard" }).click();
	await expect(card.getByRole("button", { name: "Copied" })).toBeVisible();
	await expect(card.getByRole("button", { name: "Copy to clipboard" })).toBeVisible();
	await card.getByRole("button", { name: "Show in folder" }).click();
	await card.getByRole("button", { name: "Open", exact: true }).click();
	await card.getByRole("button", { name: "Edit", exact: true }).click();
	await expect(actions(page)).toHaveAttribute("data-card-actions", "copy,reveal,open,edit");
	await page.keyboard.press("Escape");
	await expect(actions(page)).toHaveAttribute("data-card-actions", /,close$/);
});

test("delete asks first, and Escape or Cancel keeps the recording", async ({ page }) => {
	const card = await openCard(page, { mediaUrl: null });
	await expect(card.getByLabel("Preview unavailable")).toBeVisible();
	await expect(card.getByText("3.0 MB", { exact: true })).toBeVisible();
	const confirm = card.getByText("Move the recording and its files to the Trash?");

	await card.getByRole("button", { name: "Delete" }).click();
	await expect(confirm).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(confirm).toHaveCount(0);
	await card.getByRole("button", { name: "Delete" }).click();
	await card.getByRole("button", { name: "Cancel" }).click();
	await expect(confirm).toHaveCount(0);
	await expect(actions(page)).not.toHaveAttribute("data-card-actions", /.+/);

	await card.getByRole("button", { name: "Delete" }).click();
	await card.getByRole("button", { name: "Delete" }).click();
	await expect(actions(page)).toHaveAttribute("data-card-actions", "delete");
});

test("a failed action says why, and a new recording clears the message", async ({ page }) => {
	const card = await openCard(page, {
		mediaUrl: "/tests/ui/fixtures/missing.mp4",
		results: {
			edit: { success: false, error: "missing" },
			delete: { success: false, error: "outsideRecordings" },
			open: "throw",
		},
	});
	// A preview that can't load falls back to the placeholder.
	await expect(card.getByLabel("Preview unavailable")).toBeVisible();
	const alert = card.getByRole("alert");
	await card.getByRole("button", { name: "Edit", exact: true }).click();
	await expect(alert).toHaveText(
		"The recording file can’t be found. It may have been moved or deleted.",
	);
	await card.getByRole("button", { name: "Open", exact: true }).click();
	await expect(alert).toHaveText("Couldn’t open the recording.");
	await card.getByRole("button", { name: "Delete" }).click();
	await card.getByRole("button", { name: "Delete" }).click();
	await expect(alert).toHaveText("Only recordings in the recordings folder can be deleted here.");

	await page.evaluate(() =>
		(window as unknown as { __pushCard: (payload: object) => void }).__pushCard({
			id: 2,
			fileName: "recording-1700000099999.mp4",
			mediaUrl: null,
			bytes: 1_000_000,
		}),
	);
	await expect(card.getByText("recording-1700000099999.mp4")).toBeVisible();
	await expect(alert).toHaveCount(0);
});
