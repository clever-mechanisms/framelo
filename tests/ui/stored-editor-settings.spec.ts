import type { CursorTelemetryPoint } from "../../src/lib/scene/model/cursor";
import { openEditor } from "./support/preview-editor";
import { expect, type Page, test } from "./test";

test.describe.configure({ timeout: 60000 });

/** Puts editor settings an earlier version kept in the renderer's storage. */
async function storeLegacySettings(page: Page, stored: Record<string, string>) {
	await page.addInitScript((stored) => {
		for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
	}, stored);
}

test("looks saved by an earlier version come back newest first; broken ones are skipped", async ({
	page,
}) => {
	await storeLegacySettings(page, {
		"framelo.editor.presets": JSON.stringify([
			{
				id: "old",
				name: "Old look",
				createdAt: "2025-01-01T00:00:00Z",
				updatedAt: "2025-01-01T00:00:00Z",
				snapshot: { shadowIntensity: 0.25 },
			},
			{ name: "  Spaced    out  ", updatedAt: "2026-05-01T00:00:00Z", snapshot: {} },
			{ id: "nameless", name: "   ", snapshot: {} },
			"not a look",
			{ id: "bad-dates", name: "Undated", updatedAt: "yesterday", snapshot: null },
		]),
	});
	await openEditor(page);
	const looks = page.getByRole("group", { name: "Saved looks", exact: true });
	const custom = looks.getByRole("button", { name: /^(Old look|Spaced out|Undated)$/ });
	await expect(custom).toHaveText(["Undated", "Spaced out", "Old look"]);
	await looks.getByRole("button", { name: "Old look", exact: true }).click();
	await expect(page.getByRole("slider", { name: "Shadow", exact: true })).toHaveValue("0.25");
});

test("unreadable stored settings fall back to the defaults", async ({ page }) => {
	await storeLegacySettings(page, {
		"framelo.editor.presets": "{not json",
		"framelo.editor.preferences": "{not json",
	});
	await openEditor(page);
	await expect(page.getByRole("slider", { name: "Padding", exact: true })).toHaveValue("20");
	await expect(page.getByRole("button", { name: "Save current", exact: true })).toBeVisible();
});

/**
 * A fresh recording with a few clicks spread over it, as the recorder hands it over. The cursor
 * file may still be being written: the first `late.calls` reads find nothing (or fail).
 */
async function openFreshRecording(
	page: Page,
	late: { calls: number; fail?: boolean } = { calls: 0 },
) {
	await openEditor(
		page,
		(late) => {
			const samples: CursorTelemetryPoint[] = [];
			for (let timeMs = 0; timeMs <= 6000; timeMs += 50) {
				const click = timeMs === 1000 || timeMs === 3500;
				samples.push({
					timeMs,
					cx: 0.2 + (0.6 * timeMs) / 6000,
					cy: timeMs < 3000 ? 0.3 : 0.7,
					...(click ? { interactionType: "click" as const } : {}),
				});
			}
			let reads = 0;
			window.electronAPI.getCursorTelemetry = async () => {
				reads++;
				document.documentElement.dataset.cursorReads = String(reads);
				if (reads > late.calls) return { success: true, samples };
				if (late.fail) throw new Error("cursor file busy");
				return { success: true, samples: [] };
			};
			window.electronAPI.getCurrentRecordingSession = async () => ({
				success: true,
				session: { videoPath: `${location.origin}/tests/ui/fixtures/filmstrip.mp4` },
			});
		},
		late,
	);
}

const zooms = (page: Page) => page.locator('[data-timeline-item][data-variant="zoom"]');

test("a fresh recording gets zooms where it was clicked", async ({ page }) => {
	await openFreshRecording(page);
	await expect.poll(() => zooms(page).count()).toBeGreaterThan(0);
	await page.getByRole("radio", { name: "Zoom", exact: true }).click();
	await expect(
		page.getByRole("switch", { name: "Add zooms to new recordings automatically" }),
	).toBeChecked();
});

test("with automatic zooms turned off earlier, a fresh recording gets none", async ({ page }) => {
	await storeLegacySettings(page, {
		"framelo.editor.preferences": JSON.stringify({ autoApplyFreshRecordingAutoZooms: false }),
	});
	await openFreshRecording(page);
	await page.getByRole("radio", { name: "Zoom", exact: true }).click();
	await expect(
		page.getByRole("switch", { name: "Add zooms to new recordings automatically" }),
	).not.toBeChecked();
	await expect(page.getByText("Zooms in this video · 0", { exact: true })).toBeVisible();
	// Cursor data is there: suggesting zooms by hand still works.
	await page.getByRole("button", { name: "Suggest zooms from cursor", exact: true }).click();
	await expect.poll(() => zooms(page).count()).toBeGreaterThan(0);
});

for (const late of [{ calls: 2 }, { calls: 2, fail: true }]) {
	test(`cursor data that is ${late.fail ? "unreadable" : "empty"} at first still brings automatic zooms`, async ({
		page,
	}) => {
		await openFreshRecording(page, late);
		await expect.poll(() => zooms(page).count()).toBeGreaterThan(0);
		await expect(page.locator("html")).toHaveAttribute("data-cursor-reads", "3");
	});
}
