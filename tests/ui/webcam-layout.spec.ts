import { dragBy, openEditor, stableBox } from "./support/preview-editor";
import { expect, type Locator, type Page, test } from "./test";

// Many short drags, each waiting for the inspector to settle: slow on a busy machine.
test.describe.configure({ timeout: 60000 });

/** Opens the editor on a fresh recording that has webcam footage, on the Camera tab. */
async function openCameraTab(page: Page) {
	await openEditor(page, () => {
		window.electronAPI.getCurrentRecordingSession = async () => ({
			success: true,
			session: {
				videoPath: `${location.origin}/tests/ui/fixtures/filmstrip.mp4`,
				webcamPath: `${location.origin}/tests/ui/fixtures/preview.mp4`,
				timeOffsetMs: 0,
			},
		});
	});
	await page.getByRole("radio", { name: "Camera", exact: true }).click();
	const aside = page.locator("aside");
	await expect(aside.getByText("preview.mp4", { exact: true })).toBeVisible();
	return aside;
}

/** Where the webcam bubble's centre sits in the preview, as 0–1 fractions. */
async function bubbleCentre(page: Page) {
	const [bubble, preview] = await Promise.all([
		page.locator("[data-webcam-overlay]").boundingBox(),
		page.locator("[data-preview-overlay]").boundingBox(),
	]);
	return {
		x: (bubble!.x + bubble!.width / 2 - preview!.x) / preview!.width,
		y: (bubble!.y + bubble!.height / 2 - preview!.y) / preview!.height,
	};
}

const zone = (fraction: number) => (fraction < 0.4 ? 0 : fraction > 0.6 ? 1 : 0.5);

test("every camera position preset moves the bubble to that spot in the preview", async ({
	page,
}) => {
	const aside = await openCameraTab(page);
	await expect(page.locator("[data-webcam-overlay]")).toBeVisible();
	const positions = aside.getByRole("grid", { name: "Camera position" });
	const presets: Array<[string, number, number]> = [
		["Top left", 0, 0],
		["Top", 0.5, 0],
		["Top right", 1, 0],
		["Left", 0, 0.5],
		["Center", 0.5, 0.5],
		["Right", 1, 0.5],
		["Bottom left", 0, 1],
		["Bottom", 0.5, 1],
		["Bottom right", 1, 1],
	];
	for (const [name, x, y] of presets) {
		await positions.getByRole("row", { name, exact: true }).click();
		await expect(positions.getByRole("row", { name, exact: true })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		await expect
			.poll(
				async () => {
					const centre = await bubbleCentre(page);
					return [zone(centre.x), zone(centre.y)];
				},
				{ message: name },
			)
			.toEqual([x, y]);
	}
});

/** The crop rectangle in percent of the webcam frame, from its inline style. */
async function cropRect(move: Locator) {
	return move.locator("..").evaluate((element) => {
		const style = (element as HTMLElement).style;
		return {
			left: Math.round(Number.parseFloat(style.left)),
			top: Math.round(Number.parseFloat(style.top)),
			width: Math.round(Number.parseFloat(style.width)),
			height: Math.round(Number.parseFloat(style.height)),
		};
	});
}

type Rect = Awaited<ReturnType<typeof cropRect>>;

/** Waits until the crop is within 1% of `expected` on every side it names. */
async function expectCrop(move: Locator, expected: Partial<Rect>) {
	await expect
		.poll(async () => {
			const rect = await cropRect(move);
			return Math.max(
				...Object.entries(expected).map(([key, value]) =>
					Math.abs(rect[key as keyof Rect] - (value as number)),
				),
			);
		})
		.toBeLessThanOrEqual(1);
}

test.describe("webcam crop", () => {
	// Tall enough that the whole crop control sits above the inspector footer.
	test.use({ viewport: { width: 1440, height: 1500 } });

	test("the webcam crop resizes from its corners, moves, and follows the arrow keys", async ({
		page,
	}) => {
		const aside = await openCameraTab(page);
		await aside.getByRole("button", { name: "Crop and custom size", exact: true }).click();
		const move = aside.getByRole("button", { name: "Move webcam crop", exact: true });
		const corner = (name: string) =>
			aside.getByRole("slider", { name: `Resize webcam crop from ${name}`, exact: true });
		await expect(move).toBeVisible();
		await expect(corner("bottom right")).toHaveAttribute("aria-valuenow", "100");
		// The crop frame takes the camera's shape once its first frame has loaded (square until
		// then), and the panel scales in: measure it once both have settled.
		await expect
			.poll(() =>
				aside.locator("video").evaluate((video: HTMLVideoElement) => video.readyState),
			)
			.toBeGreaterThanOrEqual(2);
		const frame = await stableBox(move);
		// The frame clips half of each corner handle, so grab the quarter inside it.
		const inner: Record<string, { x: number; y: number }> = {
			"top left": { x: 11, y: 11 },
			"top right": { x: 3, y: 11 },
			"bottom right": { x: 3, y: 3 },
			"bottom left": { x: 11, y: 3 },
		};
		const dragCorner = (name: string, dx: number, dy: number) =>
			dragBy(page, corner(name), dx, dy, { from: inner[name] });

		// Corners pull the crop in; the opposite corner stays put.
		await dragCorner("bottom right", -frame.width * 0.3, -frame.height * 0.3);
		await expectCrop(move, { left: 0, top: 0, width: 70, height: 70 });
		await dragCorner("top left", frame.width * 0.1, frame.height * 0.1);
		await expectCrop(move, { left: 10, top: 10, width: 60, height: 60 });
		// A corner can't shrink the crop past its minimum size.
		await dragCorner("top right", -frame.width, frame.height);
		await expect.poll(async () => (await cropRect(move)).width).toBeLessThan(15);
		await expect(corner("top right")).toHaveAttribute("aria-valuenow", "8");
		await dragCorner("bottom left", -frame.width * 0.05, frame.height * 0.2);
		await expect.poll(async () => (await cropRect(move)).width).toBeGreaterThan(8);

		// The whole crop moves, but never past the frame's edge.
		const beforeMove = await cropRect(move);
		await dragBy(page, move, frame.width, frame.height);
		await expectCrop(move, {
			left: 100 - beforeMove.width,
			top: 100 - beforeMove.height,
			width: beforeMove.width,
		});

		// Arrow keys move by 1%, with Shift by 5%; on a corner they resize instead.
		await move.focus();
		await page.keyboard.press("ArrowLeft");
		await expect.poll(async () => (await cropRect(move)).left).toBe(100 - beforeMove.width - 1);
		await page.keyboard.press("Shift+ArrowUp");
		await expect.poll(async () => (await cropRect(move)).top).toBe(100 - beforeMove.height - 5);
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowDown");
		await expect
			.poll(() => cropRect(move))
			.toMatchObject({ left: 100 - beforeMove.width, top: 100 - beforeMove.height - 4 });
		// Other keys leave the crop alone.
		await page.keyboard.press("a");
		const afterKeys = await cropRect(move);
		await corner("top left").focus();
		await page.keyboard.press("Shift+ArrowLeft");
		await expect.poll(async () => (await cropRect(move)).width).toBe(afterKeys.width + 5);

		await aside.getByRole("button", { name: "Reset crop", exact: true }).click();
		await expect
			.poll(() => cropRect(move))
			.toEqual({ left: 0, top: 0, width: 100, height: 100 });
	});
});
