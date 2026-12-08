import { installDesktopBridge, installDesktopBridgeOverrides } from "./bridge";
import { type CursorSample, cursorMoves, DEMO_CLICKS } from "./support/cursor-telemetry";
import { EDITOR_LOAD_TIMEOUT, serveLocalMedia, silenceMedia } from "./support/editor-media";
import { expect, type Locator, type Page, test } from "./test";

test.describe.configure({ timeout: 90_000 });

const RECORDING = "/recordings/clicks.mp4";

/** The editor on a 6 s recording whose saved cursor telemetry is `samples`. */
async function openRecording(page: Page, samples: CursorSample[]) {
	await installDesktopBridge(page);
	await silenceMedia(page);
	await serveLocalMedia(page, { [RECORDING]: "filmstrip.mp4" });
	await installDesktopBridgeOverrides(
		page,
		({ video, samples }) => {
			window.electronAPI.getCurrentVideoPath = async () => ({ success: true, path: video });
			window.electronAPI.getCursorTelemetry = async () => ({
				success: true,
				samples,
			});
		},
		{ video: RECORDING, samples },
	);
	await page.goto("/?windowType=editor");
	await expect(page.locator('[data-variant="clip"]')).toHaveAttribute("data-end-ms", "6000", {
		timeout: EDITOR_LOAD_TIMEOUT,
	});
}

async function suggestZooms(page: Page) {
	await page.getByRole("button", { name: "Suggest zooms from cursor", exact: true }).click();
}

const zooms = (page: Page) => page.locator('[data-variant="zoom"]');

test("Suggest zooms finds the clicks in a recording, and then has no room for more", async ({
	page,
}) => {
	await openRecording(page, DEMO_CLICKS);
	await page.getByRole("radio", { name: "Zoom", exact: true }).click();
	await suggestZooms(page);
	const added = page.getByText(/^Added \d+ suggested zooms?$/);
	await expect(added).toBeVisible();
	const count = Number((await added.textContent())!.match(/\d+/)![0]);
	expect(count).toBeGreaterThan(0);
	await expect(zooms(page)).toHaveCount(count);
	await expect(page.getByText(`Zooms in this video · ${count}`, { exact: true })).toBeVisible();

	// Every click already has its zoom.
	await suggestZooms(page);
	await expect(page.getByText("No room for more zooms")).toBeVisible();
	await expect(zooms(page)).toHaveCount(count);
});

for (const [name, samples, message] of [
	["a recording without cursor data", [], "No cursor movement in this video"],
	[
		"a cursor that only wanders",
		cursorMoves(0, 5900, (t) => [0.1 + 0.8 * t, 0.5 + 0.3 * Math.sin(t * 12)]),
		"No clear moments to zoom in on",
	],
] as const) {
	test(`Suggest zooms explains ${name}`, async ({ page }) => {
		await openRecording(page, [...samples]);
		await page.getByRole("radio", { name: "Zoom", exact: true }).click();
		await suggestZooms(page);
		await expect(page.getByText(message)).toBeVisible();
		await expect(zooms(page)).toHaveCount(0);
	});
}

/** Drags the playhead cap to `fraction` of the clip's width. */
async function seekTo(page: Page, clip: Locator, fraction: number) {
	const box = (await clip.boundingBox())!;
	const cap = (await page.getByTestId("playhead-cap").boundingBox())!;
	await page.mouse.move(cap.x + cap.width / 2, cap.y + cap.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width * fraction, cap.y + cap.height / 2, { steps: 4 });
	await page.mouse.up();
}

test("timeline keyframes are added at the playhead, dragged and removed", async ({ page }) => {
	await openRecording(page, []);
	const clip = page.locator('[data-variant="clip"]');
	const markers = page.getByRole("button", { name: /^Keyframe @/ });
	// Timeline shortcuts work once the timeline has focus.
	await page.getByTestId("timeline-scroll").click({ position: { x: 600, y: 5 } });
	await seekTo(page, clip, 0.25);
	await page.keyboard.press("f");
	await expect(markers).toHaveCount(1);
	// One keyframe per moment: pressing again at the same time adds nothing.
	await page.keyboard.press("f");
	await expect(markers).toHaveCount(1);
	await seekTo(page, clip, 0.75);
	await page.keyboard.press("f");
	await expect(markers).toHaveCount(2);

	const first = markers.first();
	const before = Number((await first.getAttribute("title"))!.match(/@ (\d+)ms/)![1]);
	const box = (await first.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 6 });
	await page.mouse.up();
	await expect
		.poll(async () => Number((await first.getAttribute("title"))!.match(/@ (\d+)ms/)![1]))
		.toBeGreaterThan(before);

	// A right click selects without dragging; Delete removes the selected keyframe.
	await markers.last().click({ button: "right" });
	await expect(markers.last()).toHaveClass(/ring-2/);
	await page.keyboard.press("Delete");
	await expect(markers).toHaveCount(1);
});
