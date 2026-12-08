import { addAnnotation, dragBy, openEditor } from "./support/preview-editor";
import { expect, test } from "./test";

test("an annotation switches between text, image, arrow and blur and keeps each one's settings", async ({
	page,
}) => {
	await openEditor(page);
	const box = await addAnnotation(page);
	const aside = page.locator("aside");
	const type = aside.getByRole("grid", { name: "Annotation type" });

	await type.getByRole("row", { name: "Arrow", exact: true }).click();
	await expect(aside.getByRole("heading", { name: "Arrow 1" })).toBeVisible();
	const arrowPath = box.locator("svg path");
	await expect(arrowPath).toHaveAttribute("d", /^M 20 50 L 80 50/);
	await expect(arrowPath).toHaveAttribute("stroke-width", "4");
	await aside.getByRole("button", { name: "Arrow direction: up left", exact: true }).click();
	await expect(arrowPath).toHaveAttribute("d", /^M 75 75 L 25 25/);
	const thickness = aside.getByRole("slider", { name: "Thickness", exact: true });
	await thickness.focus();
	await page.keyboard.press("ArrowRight");
	await expect(arrowPath).toHaveAttribute("stroke-width", "5");

	// Text comes back with the default text, an image without a file says so.
	await type.getByRole("row", { name: "Text", exact: true }).click();
	await expect(box).toContainText("Enter text...");
	await type.getByRole("row", { name: "Image", exact: true }).click();
	await expect(box).toContainText("No image");
	// The arrow keeps the direction and thickness it had.
	await type.getByRole("row", { name: "Arrow", exact: true }).click();
	await expect(arrowPath).toHaveAttribute("d", /^M 75 75 L 25 25/);
	await expect(arrowPath).toHaveAttribute("stroke-width", "5");
	await expect(
		aside.getByRole("button", { name: "Arrow direction: up left", exact: true }),
	).toHaveAttribute("aria-pressed", "true");

	// A classic blur blurs what is behind the box, optionally under a solid colour.
	await type.getByRole("row", { name: "Blur", exact: true }).click();
	const blurLayer = box.locator('div[style*="backdrop-filter"]');
	const backdrop = () =>
		blurLayer.evaluate((element) => getComputedStyle(element).backdropFilter);
	await expect.poll(backdrop).toMatch(/^blur\(\d+(\.\d+)?px\)$/);
	const before = await backdrop();
	const amount = aside.getByRole("slider", { name: "Blur amount", exact: true });
	await amount.focus();
	await page.keyboard.press("End");
	await expect(amount).toHaveValue("100");
	await expect.poll(backdrop).not.toBe(before);
	await aside.getByRole("option", { name: "vibrant red", exact: true }).click();
	await expect(blurLayer).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
	await aside.getByRole("button", { name: "None", exact: true }).click();
	await expect(blurLayer).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});

test("dragging an annotation snaps to the frame centre unless Cmd or Ctrl is held", async ({
	page,
}) => {
	await openEditor(page);
	const box = await addAnnotation(page);
	const guides = page.locator("[data-annotation-snap-guide]");
	const frame = (await page.locator("[data-annotation-id]").locator("..").boundingBox())!;
	const start = (await box.boundingBox())!;
	// Aim the box's centre a few pixels off the frame's vertical centre line.
	const dx = frame.x + frame.width / 2 + 3 - (start.x + start.width / 2);

	let snappedGuides = -1;
	let bypassedGuides = -1;
	let restoredGuides = -1;
	await dragBy(page, box, dx, 0, {
		duringDrag: async () => {
			await page.mouse.move(start.x + start.width / 2 + dx, start.y + start.height / 2, {
				steps: 2,
			});
			await expect(guides.first()).toBeVisible();
			snappedGuides = await guides.count();
			// Holding the modifier mid-drag drops the snap without moving the pointer.
			await page.keyboard.down("Control");
			await expect(guides).toHaveCount(0);
			bypassedGuides = await guides.count();
			await page.keyboard.up("Control");
			await expect(guides.first()).toBeVisible();
			restoredGuides = await guides.count();
		},
	});
	expect(snappedGuides).toBeGreaterThan(0);
	expect(bypassedGuides).toBe(0);
	expect(restoredGuides).toBeGreaterThan(0);
	await expect(guides).toHaveCount(0);
	// Dropped while snapped: the box is centred on the frame.
	const dropped = (await box.boundingBox())!;
	expect(Math.abs(dropped.x + dropped.width / 2 - (frame.x + frame.width / 2))).toBeLessThan(1.5);

	// The same modifier during a resize stops the edges from snapping too.
	const corner = { x: dropped.width - 2, y: dropped.height - 2 };
	await dragBy(page, box, 37, 23, {
		from: corner,
		duringDrag: async () => {
			await page.keyboard.down("Meta");
			await expect(guides).toHaveCount(0);
			await page.keyboard.up("Meta");
		},
	});
	const resized = (await box.boundingBox())!;
	expect(resized.width).toBeGreaterThan(dropped.width);
});

/** A 1×1 red PNG. */
const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
	"base64",
);

test("text formatting toggles and aligns; an image annotation takes only image files", async ({
	page,
}) => {
	await openEditor(page);
	const box = await addAnnotation(page);
	const aside = page.locator("aside");
	const text = box.locator("span");
	await expect(text).toHaveText("Enter text...");
	// New text starts bold, upright and not underlined; each toggle flips its style and back.
	for (const [name, property, before, after] of [
		["Toggle bold", "font-weight", "700", "400"],
		["Toggle italic", "font-style", "normal", "italic"],
		["Toggle underline", "text-decoration-line", "none", "underline"],
	] as const) {
		const toggle = aside.getByRole("button", { name, exact: true });
		await expect(text).toHaveCSS(property, before);
		await toggle.click();
		await expect(text).toHaveCSS(property, after);
		await toggle.click();
		await expect(text).toHaveCSS(property, before);
	}
	const line = text.locator("..");
	for (const [name, justify] of [
		["Align left", "flex-start"],
		["Align right", "flex-end"],
		["Align center", "center"],
	] as const) {
		await aside.getByRole("radio", { name, exact: true }).click();
		await expect(line).toHaveCSS("justify-content", justify);
	}
	// A title preset sets its own weight; the bold toggle replaces it.
	await page.locator('[data-text-preset="title"]').click();
	await expect(page.locator("[data-animated-text]")).toHaveCount(1);
	const bold = aside.getByRole("button", { name: "Toggle bold", exact: true });
	const wasBold = await bold.getAttribute("aria-pressed");
	await bold.click();
	await expect(bold).toHaveAttribute("aria-pressed", wasBold === "true" ? "false" : "true");

	await aside
		.getByRole("grid", { name: "Annotation type" })
		.getByRole("row", { name: "Image", exact: true })
		.click();
	await expect(box).toContainText("No image");
	const upload = async (file: { name: string; mimeType: string; buffer: Buffer }) => {
		const chooser = page.waitForEvent("filechooser");
		await aside.getByRole("button", { name: "Upload image", exact: true }).click();
		await (await chooser).setFiles(file);
	};
	await upload({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("notes") });
	await expect(
		page.getByText("Please upload a JPG, PNG, GIF, or WebP image file."),
	).toBeVisible();
	await expect(box.getByRole("img", { name: "Annotation" })).toHaveCount(0);
	await upload({ name: "dot.png", mimeType: "image/png", buffer: PNG });
	await expect(page.getByText("Image uploaded successfully!")).toBeVisible();
	await expect(box.getByRole("img", { name: "Annotation" })).toHaveAttribute(
		"src",
		/^data:image\/png;base64,/,
	);
	await expect(aside.getByRole("img", { name: "Uploaded annotation" })).toBeVisible();
});
