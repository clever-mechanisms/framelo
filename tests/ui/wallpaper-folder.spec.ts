import { openEditor } from "./support/preview-editor";
import { expect, type Page, test } from "./test";

type Listing = { success: boolean; files?: string[] } | "throws";

/** Opens the editor with the app's wallpapers folder listing `listing`. */
async function openWithWallpaperFolder(page: Page, listing: Listing, projectWallpaper?: string) {
	await openEditor(
		page,
		({ listing, projectWallpaper }) => {
			window.electronAPI.listAssetDirectory = async () => {
				if (listing === "throws") throw new Error("folder unreadable");
				return listing;
			};
			if (projectWallpaper) {
				window.electronAPI.loadCurrentProjectFile = async () => ({
					success: true,
					path: "/projects/Old.frame",
					project: {
						version: 2,
						videoPath: `${location.origin}/tests/ui/fixtures/filmstrip.mp4`,
						editor: { wallpaper: projectWallpaper },
					},
				});
			}
		},
		{ listing, projectWallpaper },
	);
}

const wallpaperTiles = (page: Page) =>
	page
		.locator("aside [data-background-panel] button[aria-pressed]")
		.evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute("aria-label")));

test("the gallery shows only the wallpapers the app's folder still has", async ({ page }) => {
	await openWithWallpaperFolder(page, {
		success: true,
		files: ["tahoe-light.jpg", "sonoma-dark.jpg", "wispysky.mp4", "notes.txt"],
	});
	await expect.poll(() => wallpaperTiles(page)).toEqual(["Tahoe Light", "Sonoma Dark"]);
	await page.getByRole("row", { name: "Video", exact: true }).click();
	await expect.poll(() => wallpaperTiles(page)).toEqual(["Wispy Sky"]);
});

const brokenFolders: Array<[string, Listing]> = [
	["an unreadable folder", "throws"],
	["a failed listing", { success: false }],
	["a folder without images", { success: true, files: ["notes.txt"] }],
	["a folder with none of the known wallpapers", { success: true, files: ["mine.jpg"] }],
];
for (const [name, listing] of brokenFolders) {
	test(`${name} keeps the full gallery`, async ({ page }) => {
		await openWithWallpaperFolder(page, listing);
		await expect.poll(async () => (await wallpaperTiles(page)).length).toBe(24);
	});
}

test("a project whose wallpaper is gone from the folder shows the default one", async ({
	page,
}) => {
	await openWithWallpaperFolder(
		page,
		{ success: true, files: ["tahoe-light.jpg", "sonoma-dark.jpg"] },
		"/wallpapers/ventura.jpg",
	);
	await expect
		.poll(() =>
			page
				.locator("[data-preview-overlay]")
				.locator("..")
				.evaluate((stage) =>
					[...stage.querySelectorAll<HTMLElement>("div")]
						.map((element) => element.style.backgroundImage)
						.find((image) => image.includes("wallpapers")),
				),
		)
		.toContain("tahoe-light");
});
