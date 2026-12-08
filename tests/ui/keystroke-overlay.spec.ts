import type { GlobalHotkeysState } from "../../src/lib/globalHotkeys";
import type { KeystrokeEvent, KeystrokeModifier } from "../../src/lib/keystrokes";
import { openEditor, seekToFraction, toggleSwitch } from "./support/preview-editor";
import { expect, type Locator, type Page, test } from "./test";

type Press = [timeMs: number, code: string, key: string, modifiers?: KeystrokeModifier[]];

/** Opens a recording whose keystrokes are `presses`, with `hotkeys` set in Preferences. */
async function openWithKeystrokes(
	page: Page,
	presses: Press[],
	hotkeys: GlobalHotkeysState = { hotkeys: {}, unavailable: [] },
) {
	await openEditor(
		page,
		({ presses, hotkeys }) => {
			const events = presses.flatMap(
				([timeMs, code, key, modifiers = []]): KeystrokeEvent[] => [
					{ timeMs, type: "down", code, key, modifiers },
					{ timeMs: timeMs + 80, type: "up", code, key, modifiers },
				],
			);
			window.electronAPI.getKeystrokeTelemetry = async () => ({ success: true, events });
			window.electronAPI.getGlobalHotkeys = async () => hotkeys;
		},
		{ presses, hotkeys },
	);
	await page.getByRole("radio", { name: "Keys", exact: true }).click();
	await toggleSwitch(page, "Show keystrokes");
	return page.locator("[data-keystroke-overlay]");
}

/** Painted pixels in the overlay's top and bottom halves, and a fingerprint of them. */
function paintedHalves(canvas: Locator) {
	return canvas.evaluate((element) => {
		const canvas = element as HTMLCanvasElement;
		const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
		let top = 0;
		let bottom = 0;
		let fingerprint = 0;
		for (let index = 3; index < data.length; index += 4) {
			if (data[index] === 0) continue;
			fingerprint = (fingerprint * 31 + index + data[index - 3]) % 1_000_000_007;
			if ((index - 3) / 4 < (canvas.width * canvas.height) / 2) top++;
			else bottom++;
		}
		return { top, bottom, painted: top + bottom, fingerprint, width: canvas.width };
	});
}

const painted = async (canvas: Locator) => (await paintedHalves(canvas)).painted;
const fingerprint = async (canvas: Locator) => (await paintedHalves(canvas)).fingerprint;

test("recorded keystrokes show on the preview where and how the Keys tab says", async ({
	page,
}) => {
	const canvas = await openWithKeystrokes(page, [
		[300, "KeyS", "s", ["meta"]],
		[1000, "KeyH", "h"],
		[1150, "KeyI", "i"],
	]);
	const aside = page.locator("aside");
	await expect(aside.getByRole("status").first()).toContainText("Key presses recorded: 3");
	await expect(canvas).toHaveCount(1);

	// The shortcut shows at the bottom while it is pressed.
	await seekToFraction(page, 0.06);
	await expect.poll(async () => (await paintedHalves(canvas)).bottom).toBeGreaterThan(0);
	expect((await paintedHalves(canvas)).top).toBe(0);
	const regular = (await paintedHalves(canvas)).bottom;

	// Bigger text paints more; the Top position moves it up.
	const size = aside.getByRole("slider", { name: "Size", exact: true });
	await size.focus();
	await page.keyboard.press("End");
	await expect.poll(async () => (await paintedHalves(canvas)).bottom).toBeGreaterThan(regular);
	await aside
		.getByRole("grid", { name: "Position" })
		.getByRole("row", { name: "Top", exact: true })
		.click();
	await expect.poll(async () => (await paintedHalves(canvas)).top).toBeGreaterThan(0);
	expect((await paintedHalves(canvas)).bottom).toBe(0);

	// Without shortcuts ⌘S is not shown at all.
	await toggleSwitch(page, "Shortcuts");
	await expect.poll(() => painted(canvas)).toBe(0);

	// Typed text still shows, and the overlay redraws at a new preview size.
	await seekToFraction(page, 0.19);
	await expect.poll(() => painted(canvas)).toBeGreaterThan(0);
	const { width } = await paintedHalves(canvas);
	await page.setViewportSize({ width: 1200, height: 900 });
	await expect.poll(async () => (await paintedHalves(canvas)).width).not.toBe(width);
	await expect.poll(() => painted(canvas)).toBeGreaterThan(0);

	// Long after the last key the overlay is empty.
	await seekToFraction(page, 0.8);
	await expect.poll(() => painted(canvas)).toBe(0);
});

test("recording shortcuts stay hidden; special keys, case, weight and timing are settings", async ({
	page,
}) => {
	const canvas = await openWithKeystrokes(
		page,
		[
			[300, "Digit2", "2", ["meta", "shift"]],
			[2400, "Enter", "Enter"],
			[3600, "KeyA", "a"],
		],
		{
			hotkeys: { toggleRecording: { code: "Digit2", meta: true, shift: true } },
			unavailable: [],
		},
	);
	const aside = page.locator("aside");

	// ⌘⇧2 starts and stops recordings, so it is not shown...
	await seekToFraction(page, 0.06);
	await expect.poll(() => painted(canvas)).toBe(0);
	// ...until Preferences no longer uses it.
	await page.evaluate(() => {
		window.electronAPI.getGlobalHotkeys = async () => ({ hotkeys: {}, unavailable: [] });
		window.dispatchEvent(new Event("framelo:global-hotkeys-changed"));
	});
	await expect.poll(() => painted(canvas)).toBeGreaterThan(0);

	// Enter shows as a symbol, unless special keys are off.
	await seekToFraction(page, 0.41);
	await expect.poll(() => painted(canvas)).toBeGreaterThan(0);
	await toggleSwitch(page, "Special keys");
	await expect.poll(() => painted(canvas)).toBe(0);

	// A typed letter changes with Uppercase and with the weight.
	await seekToFraction(page, 0.61);
	await expect.poll(() => painted(canvas)).toBeGreaterThan(0);
	const lower = await fingerprint(canvas);
	await toggleSwitch(page, "Uppercase");
	await expect.poll(() => fingerprint(canvas)).not.toBe(lower);
	const upper = await fingerprint(canvas);
	await aside
		.getByRole("grid", { name: "Weight" })
		.getByRole("row", { name: "Bold", exact: true })
		.click();
	await expect.poll(() => fingerprint(canvas)).not.toBe(upper);

	// It is gone a second later, unless it is told to stay on screen longer.
	await seekToFraction(page, 0.8);
	await expect.poll(() => painted(canvas)).toBe(0);
	await aside.getByRole("button", { name: "Fine-tune timing", exact: true }).click();
	const linger = aside.getByRole("slider", { name: "Stay on screen", exact: true });
	await linger.focus();
	await page.keyboard.press("End");
	await expect.poll(() => painted(canvas)).toBeGreaterThan(0);
});
