import { installDesktopBridge, installDesktopBridgeOverrides } from "../bridge";
import { expect, type Locator, type Page, test } from "../test";

/**
 * Opens the editor on the 6 s filmstrip recording and waits for its clip. `bridge` runs in the
 * page before the app (see installDesktopBridgeOverrides) to stub what the recording comes with.
 */
export async function openEditor<T>(page: Page, bridge?: (arg: T) => void, arg?: T) {
	await installDesktopBridge(page, "filmstrip.mp4");
	if (bridge) await installDesktopBridgeOverrides(page, bridge, arg);
	// A cold dev server compiles the whole editor first: give that its own time budget.
	test.info().setTimeout(test.info().timeout + 40000);
	await page.goto("/?windowType=editor");
	await expect(page.locator('[data-variant="clip"]')).toHaveAttribute("data-end-ms", "6000", {
		timeout: 40000,
	});
}

/** Clicks an inspector switch the way a person does: on its visible track. */
export async function toggleSwitch(page: Page, name: string) {
	await page
		.locator('aside [data-slot="switch"]')
		.filter({ has: page.getByRole("switch", { name, exact: true }) })
		.locator('[data-slot="switch-control"]')
		.click();
}

/** Moves the playhead to `fraction` of the first clip by clicking the ruler above it. */
export async function seekToFraction(page: Page, fraction: number) {
	const clip = page.locator('[data-variant="clip"]').first().locator(".timeline-block");
	const box = (await clip.boundingBox())!;
	const row = (await page.locator('[data-timeline-row="row-clip"]').boundingBox())!;
	await page.mouse.click(box.x + box.width * fraction, row.y - 8);
}

export const playheadLabel = (page: Page) =>
	page.getByTestId("playhead-cap").getAttribute("aria-label");

/** Adds an annotation at the playhead from the annotation track's header button. */
export async function addAnnotation(page: Page) {
	await page
		.locator('[data-timeline-track-header^="row-annotation"]')
		.getByRole("button")
		.first()
		.click();
	const box = page.locator("[data-annotation-id]").last();
	await expect(box).toBeVisible();
	return box;
}

/**
 * Drags `target` from its centre (or `from`, relative to its on-screen box) by `dx`/`dy` pixels.
 * The grab point must not be covered.
 */
export async function dragBy(
	page: Page,
	target: Locator,
	dx: number,
	dy: number,
	options: { from?: { x: number; y: number }; duringDrag?: () => Promise<void> } = {},
) {
	await target.scrollIntoViewIfNeeded();
	// A panel can still be settling around a target whose own box is already stable; press only
	// once the point really hits the target, as a user's click would.
	let start = { x: 0, y: 0 };
	await expect
		.poll(async () => {
			const box = await stableBox(target);
			start = {
				x: box.x + (options.from?.x ?? box.width / 2),
				y: box.y + (options.from?.y ?? box.height / 2),
			};
			return target.evaluate((element, point) => {
				const hit = document.elementFromPoint(point.x, point.y);
				return hit !== null && element.contains(hit);
			}, start);
		})
		.toBe(true);
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move(start.x + dx / 2, start.y + dy / 2, { steps: 4 });
	await options.duringDrag?.();
	await page.mouse.move(start.x + dx, start.y + dy, { steps: 4 });
	await page.mouse.up();
}

/** The target's on-screen box once it stops moving (panels slide and scale in). */
export async function stableBox(target: Locator) {
	const read = () =>
		target.evaluate(
			(element) =>
				new Promise<string>((resolve) =>
					requestAnimationFrame(() => {
						const first = JSON.stringify(element.getBoundingClientRect());
						requestAnimationFrame(() => {
							const second = JSON.stringify(element.getBoundingClientRect());
							resolve(first === second ? second : "");
						});
					}),
				),
		);
	let box = "";
	await expect
		.poll(async () => {
			box = await read();
			return box;
		})
		.not.toBe("");
	const { x, y, width, height } = JSON.parse(box) as DOMRect;
	return { x, y, width, height };
}
