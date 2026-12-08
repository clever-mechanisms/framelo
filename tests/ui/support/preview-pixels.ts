import { expect, type Locator, type Page } from "../test";
import { stableBox } from "./preview-editor";

/** A screenshot of `target` (the preview by default) once it stops moving. */
async function previewShot(page: Page, target?: Locator) {
	const box = await stableBox(target ?? page.locator("[data-preview-overlay]"));
	return page.screenshot({ clip: box, animations: "disabled" });
}

/**
 * How two same-sized screenshots differ: the share of pixels that changed visibly, and the
 * twentieths of the width (0, 0.05 … 0.95) holding those pixels. Decoded in the page.
 */
export function compareShots(page: Page, before: Buffer, after: Buffer) {
	return page.evaluate(
		async ([a, b]) => {
			const pixels = async (base64: string) => {
				const image = new Image();
				image.src = `data:image/png;base64,${base64}`;
				await image.decode();
				const canvas = document.createElement("canvas");
				canvas.width = image.width;
				canvas.height = image.height;
				const context = canvas.getContext("2d")!;
				context.drawImage(image, 0, 0);
				return context.getImageData(0, 0, image.width, image.height);
			};
			const [first, second] = await Promise.all([pixels(a), pixels(b)]);
			const columns = new Set<number>();
			let changed = 0;
			for (let index = 0; index < first.data.length; index += 4) {
				const delta =
					Math.abs(first.data[index] - second.data[index]) +
					Math.abs(first.data[index + 1] - second.data[index + 1]) +
					Math.abs(first.data[index + 2] - second.data[index + 2]);
				if (delta <= 60) continue;
				changed++;
				columns.add(Math.floor(((index / 4) % first.width) / (first.width / 20)));
			}
			return {
				share: changed / (first.width * first.height),
				columns: [...columns].sort((x, y) => x - y).map((column) => column / 20),
			};
		},
		[before.toString("base64"), after.toString("base64")],
	);
}

/** Waits until the preview has settled (two shots in a row match) and returns that shot. */
export async function settledShot(page: Page, target?: Locator) {
	let shot: Buffer = Buffer.alloc(0);
	await expect
		.poll(async () => {
			const first = await previewShot(page, target);
			shot = await previewShot(page, target);
			return first.equals(shot);
		})
		.toBe(true);
	return shot;
}

/** Waits until the settled preview differs from `before` by more than `minShare` of its pixels. */
export async function expectPreviewChange(
	page: Page,
	before: Buffer,
	minShare = 0.001,
	target?: Locator,
) {
	let after = before;
	await expect
		.poll(async () => {
			after = await settledShot(page, target);
			return (await compareShots(page, before, after)).share;
		})
		.toBeGreaterThan(minShare);
	return after;
}

/** Waits until the settled preview matches `reference` but for `maxShare` of its pixels. */
export async function expectPreviewMatch(
	page: Page,
	reference: Buffer,
	maxShare = 0.005,
	target?: Locator,
) {
	await expect
		.poll(async () => {
			const shot = await settledShot(page, target);
			return (await compareShots(page, reference, shot)).share;
		})
		.toBeLessThanOrEqual(maxShare);
}
