import { installDesktopBridge } from "./bridge";
import { expect, type Page, test } from "./test";

async function openEditor(page: Page) {
	await installDesktopBridge(page, "filmstrip.mp4");
	await page.goto("/?windowType=editor");
	await expect(page.locator('[data-variant="clip"]').locator("img").first()).toBeVisible({
		timeout: 20000,
	});
	await page.evaluate(() => {
		window.electronAPI.openAudioFilePicker = async () => ({
			success: true,
			path: `${location.origin}/tests/ui/fixtures/filmstrip.mp4`,
		});
	});
}

const header = (page: Page, rowId: string) =>
	page.locator(`[data-timeline-track-header="${rowId}"]`);

test("named tracks add items on their own lane and explain cutting", async ({ page }) => {
	test.setTimeout(90000);
	await openEditor(page);
	const toolbar = page.getByTestId("timeline-toolbar");

	// Moved out of the timeline area: aspect ratio, crop and zoom suggestions.
	for (const name of ["16:9", "Crop Video", "Suggest Zooms from Cursor", "Add Zoom (Z)"]) {
		await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
	}
	await expect(toolbar.getByRole("button", { name: "Split at playhead (C)" })).toContainText(
		"Split at playhead",
	);
	await expect(page.getByTestId("timeline-navigation-hint")).toContainText("scroll to zoom");

	await expect(header(page, "row-clip")).toHaveText("Video");
	await expect(header(page, "row-zoom")).toHaveText("Zoom");
	// Text and shapes and Audio always have a lane with its +, even before anything is added.
	const emptyAnnotationHeader = page.locator('[data-timeline-track-header^="row-annotation"]');
	await expect(emptyAnnotationHeader).toHaveCount(1);
	await expect(emptyAnnotationHeader).toContainText("Text and shapes");
	await expect(
		emptyAnnotationHeader.getByRole("button", { name: /^Add text, arrow, image or blur/ }),
	).toBeVisible();
	await expect(page.getByText("Press A or + to add text and shapes")).toBeVisible();
	const emptyAudioHeader = page.locator('[data-timeline-track-header^="row-audio"]');
	await expect(emptyAudioHeader).toHaveCount(1);
	await expect(emptyAudioHeader).toContainText("Audio");
	await expect(
		emptyAudioHeader.getByRole("button", { name: "Add audio file", exact: true }),
	).toBeVisible();
	await expect(page.getByText("Click + to add an audio file")).toBeVisible();
	await expect(page.getByText("Click or press Z to add a zoom")).toBeVisible();
	const clipRow = page.locator('[data-timeline-row="row-clip"]');
	const clipHeaderBox = (await header(page, "row-clip").boundingBox())!;
	const clipRowBox = (await clipRow.boundingBox())!;
	expect(clipHeaderBox.x + clipHeaderBox.width).toBeLessThanOrEqual(clipRowBox.x + 1);
	expect(Math.abs(clipHeaderBox.y - clipRowBox.y)).toBeLessThan(1);
	expect(Math.abs(clipHeaderBox.height - clipRowBox.height)).toBeLessThan(1);

	// The zoom header button adds a zoom at the playhead and its tooltip shows the shortcut.
	const addZoom = header(page, "row-zoom").getByRole("button", {
		name: "Add zoom at playhead (Z)",
		exact: true,
	});
	// Tooltips open on hover once the pointer has been used, as in normal use.
	await header(page, "row-zoom").getByText("Zoom").click();
	await addZoom.hover();
	const tooltip = page.getByRole("tooltip");
	await expect(tooltip).toContainText("Add zoom at playhead");
	await expect(tooltip).toContainText("Z");
	await addZoom.click();
	const zoom = page.locator('[data-variant="zoom"]');
	await expect(zoom).toHaveCount(1);
	await expect(zoom).toHaveAttribute("data-start-ms", "0");
	await expect(page.getByText("Click or press Z to add a zoom")).toHaveCount(0);
	// The block uses the inspector's words for where the zoom looks.
	await expect(zoom.locator(".zoom-mode")).toHaveText("Cursor");
	await expect(zoom.locator("[title]").filter({ hasText: "Cursor" })).toHaveAttribute(
		"title",
		/Follow the cursor/,
	);

	// Clicking a track header neither seeks nor clears the selection.
	await zoom.click();
	await expect(page.getByRole("button", { name: "Delete zoom", exact: true })).toBeVisible();
	await page.getByTestId("playhead-cap").focus();
	const playheadBefore = await page.getByTestId("playhead-cap").getAttribute("aria-label");
	await header(page, "row-clip").getByText("Video").click();
	await expect(page.getByRole("button", { name: "Delete zoom", exact: true })).toBeVisible();
	await expect(page.getByTestId("playhead-cap")).toHaveAttribute("aria-label", playheadBefore!);

	// "Add layer" fills the empty lane first; the lane's own + adds to that lane.
	await toolbar.getByRole("button", { name: "Add layer", exact: true }).click();
	await page.getByRole("menuitem", { name: "Text and shapes", exact: true }).click();
	const annotations = page.locator('[data-variant="annotation"]');
	await expect(annotations).toHaveCount(1);
	const annotationHeader = page.locator('[data-timeline-track-header^="row-annotation"]');
	await expect(annotationHeader).toHaveCount(1);
	await expect(annotationHeader).toContainText("Text and shapes");
	const annotationRowId = await annotationHeader.getAttribute("data-timeline-track-header");
	await annotationHeader.getByRole("button", { name: /^Add text, arrow, image or blur/ }).click();
	await expect(annotations).toHaveCount(2);
	await expect(page.locator('[data-timeline-track-header^="row-annotation"]')).toHaveCount(1);
	await expect(
		page.locator(`[data-timeline-row="${annotationRowId}"] [data-variant="annotation"]`),
	).toHaveCount(2);

	await toolbar.getByRole("button", { name: "Add layer", exact: true }).click();
	await page.getByRole("menuitem", { name: "Audio file", exact: true }).click();
	await expect(page.locator('[data-variant="audio"]')).toHaveCount(1);
	await expect(page.getByText("Click + to add an audio file")).toHaveCount(0);
	const audioHeader = page.locator('[data-timeline-track-header^="row-audio"]');
	await expect(audioHeader).toHaveCount(1);
	await expect(audioHeader).toContainText("Audio");
	await expect(
		audioHeader.getByRole("button", { name: "Add audio file", exact: true }),
	).toBeVisible();

	// Split at playhead splits the video track.
	const clips = page.locator('[data-variant="clip"]');
	const laneBox = (await clipRow.boundingBox())!;
	await page.mouse.click(laneBox.x + laneBox.width / 2, laneBox.y - 8);
	await expect
		.poll(() => page.getByTestId("playhead-cap").getAttribute("aria-label"))
		.toBe("Playhead 0:03.0");
	await toolbar.getByRole("button", { name: "Split at playhead (C)" }).click();
	await expect(clips).toHaveCount(2);

	// The tutorial stays reachable from the video track header.
	await header(page, "row-clip").getByRole("button", { name: "How cutting works" }).click();
	const help = page.getByRole("dialog", { name: "How cutting works" });
	await expect(help).toBeVisible();
	await expect(help).toContainText("Split");
	await expect(help).toContainText("Remove a part");
	await page.keyboard.press("Escape");
	await expect(help).toHaveCount(0);
	await expect(clips).toHaveCount(2);
});

test("track header buttons show a focus ring for the keyboard, not after a mouse click", async ({
	page,
}) => {
	test.setTimeout(90000);
	await openEditor(page);
	const buttons = [
		header(page, "row-zoom").getByRole("button", { name: "Add zoom at playhead (Z)" }),
		page
			.locator('[data-timeline-track-header^="row-annotation"]')
			.getByRole("button", { name: /^Add text, arrow, image or blur/ }),
		page
			.locator('[data-timeline-track-header^="row-audio"]')
			.getByRole("button", { name: "Add audio file", exact: true }),
	];
	for (const button of buttons) {
		await button.click();
		await page.mouse.move(900, 500);
		await expect(button).toBeFocused();
		await expect(button).not.toHaveAttribute("data-focus-visible", "true");
	}
	await page.keyboard.press("Escape");

	// Keyboard focus still shows the ring.
	const addZoom = buttons[0];
	await addZoom.focus();
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Tab");
	await expect(addZoom).toBeFocused();
	await expect(addZoom).toHaveAttribute("data-focus-visible", "true");
});

test("timeline zoom control follows and drives the visible range", async ({ page }) => {
	test.setTimeout(90000);
	await openEditor(page);
	const toolbar = page.getByTestId("timeline-toolbar");
	const slider = toolbar.getByRole("slider", { name: "Timeline zoom" });
	const zoomIn = toolbar.getByRole("button", { name: "Zoom in on the timeline" });
	const zoomOut = toolbar.getByRole("button", { name: "Zoom out on the timeline" });
	await page.getByRole("button", { name: "Add zoom at playhead (Z)", exact: true }).click();
	const zoomBlock = page.locator('[data-variant="zoom"] .timeline-block');
	await expect(zoomBlock).toBeVisible();

	await expect(slider).toHaveValue("0");
	await expect(zoomOut).toBeDisabled();
	const fullWidth = (await zoomBlock.boundingBox())!.width;

	await zoomIn.click();
	await zoomIn.click();
	await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(0);
	await expect
		.poll(async () => (await zoomBlock.boundingBox())!.width)
		.toBeGreaterThan(fullWidth * 1.2);
	await expect(zoomOut).toBeEnabled();

	// The clip runs past the right edge: that side is a cut, with no trim grip.
	const clipBlock = page.locator('[data-variant="clip"] .timeline-block');
	await expect(clipBlock).toHaveAttribute("data-cut-end", "true");
	await expect(clipBlock).not.toHaveAttribute("data-cut-start", "true");
	await expect(clipBlock.locator('[title="Resize right"]')).toBeHidden();
	await expect(clipBlock.locator('[title="Resize left"]')).toBeVisible();
	await expect(zoomBlock).not.toHaveAttribute("data-cut-end", "true");

	// Keyboard on the slider works too, and zooming fully out restores the whole video.
	await slider.focus();
	await page.keyboard.press("Home");
	await expect(slider).toHaveValue("0");
	await expect
		.poll(async () => Math.abs((await zoomBlock.boundingBox())!.width - fullWidth))
		.toBeLessThan(2);

	// ⌘/Ctrl + scroll on the timeline zooms, and the slider follows.
	const lane = page.locator('[data-timeline-row="row-clip"]');
	const box = (await lane.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.keyboard.down("Control");
	await page.mouse.wheel(0, -400);
	await page.keyboard.up("Control");
	await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(0);
});

test("every lane header stays in view as layers are added", async ({ page }) => {
	test.setTimeout(90000);
	await openEditor(page);
	const toolbar = page.getByTestId("timeline-toolbar");
	const scroll = page.getByTestId("timeline-scroll");
	const isInView = async (rowId: string) => {
		const box = (await scroll.boundingBox())!;
		const lane = (await header(page, rowId).boundingBox())!;
		return lane.y >= box.y - 1 && lane.y + lane.height <= box.y + box.height + 1;
	};
	const addLayer = async (name: string) => {
		await toolbar.getByRole("button", { name: "Add layer", exact: true }).click();
		await page.getByRole("menuitem", { name, exact: true }).click();
	};

	// Two Text and shapes lanes: the panel grows, so Audio and its + stay visible.
	await header(page, "row-annotation-0")
		.getByRole("button", { name: /^Add text, arrow, image or blur/ })
		.click();
	await addLayer("Text and shapes");
	await expect(page.locator('[data-timeline-track-header^="row-annotation"]')).toHaveCount(2);
	for (const rowId of ["row-clip", "row-zoom", "row-annotation-0", "row-annotation-1"]) {
		expect(await isInView(rowId)).toBe(true);
	}
	const audioHeader = page.locator('[data-timeline-track-header^="row-audio"]');
	expect(await isInView((await audioHeader.getAttribute("data-timeline-track-header"))!)).toBe(
		true,
	);
	await expect(scroll).toHaveJSProperty("scrollTop", 0);

	// Past the panel's maximum height the lanes scroll, and a new layer's lane is
	// scrolled into view with its header.
	await addLayer("Audio file");
	await addLayer("Audio file");
	await addLayer("Audio file");
	await expect(audioHeader).toHaveCount(3);
	await expect(page.getByRole("button", { name: /^Back to Audio/ })).toBeVisible();
	const lastAudio = (await audioHeader.last().getAttribute("data-timeline-track-header"))!;
	await expect.poll(() => isInView(lastAudio)).toBe(true);
	const overflow = await scroll.evaluate((element) => ({
		scrollTop: element.scrollTop,
		scrollable: element.scrollHeight > element.clientHeight,
	}));
	expect(overflow.scrollable).toBe(true);
	expect(overflow.scrollTop).toBeGreaterThan(0);
});

test("the whole inspector rail stays clickable above the timeline in short windows", async ({
	page,
}) => {
	test.setTimeout(90000);
	// The editor window's minimum size.
	await page.setViewportSize({ width: 800, height: 600 });
	await openEditor(page);
	const panel = page.locator("[data-timeline-panel]");
	const expectRailClear = async () => {
		const timelineTop = (await panel.boundingBox())!.y;
		for (const name of ["Look", "Zoom", "Cursor", "Camera", "Captions", "Keys", "Audio"]) {
			const tab = page.getByRole("radio", { name, exact: true });
			const box = (await tab.boundingBox())!;
			expect(box.y + box.height, name).toBeLessThanOrEqual(timelineTop);
			expect(
				await tab.evaluate((element) => {
					const rect = element.getBoundingClientRect();
					const hit = document.elementFromPoint(
						rect.x + rect.width / 2,
						rect.y + rect.height / 2,
					);
					return Boolean(hit && element.contains(hit));
				}),
				name,
			).toBe(true);
		}
	};
	await expectRailClear();
	await page.getByRole("radio", { name: "Audio", exact: true }).click();
	await expect(page.getByRole("radio", { name: "Audio", exact: true })).toBeChecked();

	// More lanes than fit: the timeline keeps its height and its lanes scroll instead.
	const toolbar = page.getByTestId("timeline-toolbar");
	for (let index = 0; index < 4; index++) {
		await toolbar.getByRole("button", { name: "Add layer", exact: true }).click();
		await page.getByRole("menuitem", { name: "Text and shapes", exact: true }).click();
	}
	await expect(page.locator('[data-timeline-track-header^="row-annotation"]')).toHaveCount(4);
	await expectRailClear();
	const scroll = page.getByTestId("timeline-scroll");
	expect(await scroll.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(
		true,
	);
});

test("captions get a named track with its own + once they are shown", async ({ page }) => {
	test.setTimeout(90000);
	await openEditor(page);
	const captionsHeader = header(page, "row-captions");
	await expect(captionsHeader).toHaveCount(0);

	await page.getByRole("radio", { name: "Captions", exact: true }).click();
	const show = page.getByRole("switch", { name: "Show captions", exact: true });
	await page
		.locator('[data-slot="switch"]')
		.filter({ has: show })
		.locator('[data-slot="switch-control"]')
		.click();
	await expect(show).toBeChecked();

	// The lane lives in the lower strip of the video clips; its header sits beside it.
	await expect(captionsHeader).toContainText("Captions");
	await expect(header(page, "row-clip")).toContainText("Video");
	await expect(page.getByTestId("caption-lane-outline")).toBeVisible();
	const headerBox = (await captionsHeader.boundingBox())!;
	const laneBox = (await page.locator('[data-timeline-row="row-captions"]').boundingBox())!;
	expect(Math.abs(headerBox.y - laneBox.y)).toBeLessThan(1);
	const videoLabel = (await header(page, "row-clip").getByText("Video").boundingBox())!;
	expect(videoLabel.y + videoLabel.height).toBeLessThanOrEqual(headerBox.y);

	await captionsHeader
		.getByRole("button", { name: "Add caption at playhead", exact: true })
		.click();
	const caption = page.locator('[data-variant="caption"]');
	await expect(caption).toHaveCount(1);
	await expect(caption).toHaveAttribute("data-start-ms", "0");
	await expect(page.getByRole("button", { name: /^Back to Captions/ })).toBeVisible();
	await expect(page.getByTestId("caption-lane-outline")).toHaveCount(0);
});

test("Suggest zooms from cursor works with automatic zooms turned off", async ({ page }) => {
	test.setTimeout(90000);
	await openEditor(page);
	await page.getByRole("radio", { name: "Zoom", exact: true }).click();
	const autoZooms = page.getByRole("switch", {
		name: "Add zooms to new recordings automatically",
	});
	await page
		.locator('[data-slot="switch"]')
		.filter({ has: autoZooms })
		.locator('[data-slot="switch-control"]')
		.click();
	await expect(autoZooms).not.toBeChecked();
	await page.getByRole("button", { name: "Suggest zooms from cursor", exact: true }).click();
	// The fixture has no cursor data, so the suggestion runs and says what it found.
	await expect(page.getByText("No cursor movement in this video")).toBeVisible();
	await expect(page.getByText(/cursor looping/)).toHaveCount(0);
});
