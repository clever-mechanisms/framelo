import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NativeMacWindowSource } from "../../ipcCore/types";

const mocks = vi.hoisted(() => ({
	getSources: vi.fn(),
	nativeWindows: vi.fn(),
	windowTitles: [] as string[],
	displays: [] as Array<{ id: number; bounds: { x: number; y: number } }>,
	primaryDisplayId: 1,
}));
vi.mock("electron", () => ({
	app: { getName: () => "Framelo" },
	BrowserWindow: {
		getAllWindows: () => mocks.windowTitles.map((title) => ({ getTitle: () => title })),
	},
	desktopCapturer: { getSources: mocks.getSources },
}));
vi.mock("../../ipcCore/constants", () => ({ ALLOW_FRAMELO_WINDOW_CAPTURE: false }));
vi.mock("../cursor/bounds", () => ({ getNativeMacWindowSources: mocks.nativeWindows }));
vi.mock("../../ipcCore/utils", () => ({
	getScreen: () => ({
		getAllDisplays: () => mocks.displays,
		getPrimaryDisplay: () => ({ id: mocks.primaryDisplayId }),
	}),
}));

import { getDesktopSources } from "./desktopSources";

function image(dataUrl: string) {
	return { toDataURL: () => dataUrl };
}

function electronSource(id: string, name: string, display_id = "") {
	return { id, name, display_id, thumbnail: image(`thumb:${id}`), appIcon: image(`icon:${id}`) };
}

function nativeWindow(source: Partial<NativeMacWindowSource> & { id: string }) {
	return { name: source.windowTitle ?? "", ...source };
}

let listingSize = 0;
// Every call uses a fresh thumbnail size so the short-lived listing cache never interferes.
function uniqueOptions(types: Array<"screen" | "window">, fetchWindowIcons = false) {
	listingSize += 1;
	return { types, thumbnailSize: { width: listingSize, height: listingSize }, fetchWindowIcons };
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.windowTitles = [];
	mocks.displays = [];
	mocks.primaryDisplayId = 1;
	mocks.nativeWindows.mockResolvedValue([]);
	mocks.getSources.mockResolvedValue([]);
});

describe("screen sources", () => {
	it("lists displays left to right, marks the primary one and matches sources by display id", async () => {
		mocks.displays = [
			{ id: 2, bounds: { x: 1920, y: 0 } },
			{ id: 1, bounds: { x: 0, y: 0 } },
		];
		mocks.getSources.mockResolvedValue([
			electronSource("screen:2:0", "Built-in", "2"),
			electronSource("screen:1:0", "External", "1"),
		]);

		const sources = await getDesktopSources(uniqueOptions(["screen"]));

		expect(
			sources.map(({ id, name, originalName, thumbnail }) => [
				id,
				name,
				originalName,
				thumbnail,
			]),
		).toEqual([
			["screen:1:0", "Screen 1 (Primary)", "External", "thumb:screen:1:0"],
			["screen:2:0", "Screen 2", "Built-in", "thumb:screen:2:0"],
		]);
		expect(mocks.getSources).toHaveBeenCalledWith(
			expect.objectContaining({ types: ["screen"] }),
		);
	});

	it("matches by position when display ids differ but the counts agree", async () => {
		mocks.displays = [{ id: 7, bounds: { x: 0, y: 0 } }];
		mocks.getSources.mockResolvedValue([electronSource("screen:99:0", "Display", "99")]);

		const [source] = await getDesktopSources(uniqueOptions(["screen"]));

		expect(source).toMatchObject({ id: "screen:99:0", display_id: "7" });
	});

	it("falls back to a synthetic id, or fails a strict listing, when a display has no source", async () => {
		mocks.displays = [
			{ id: 1, bounds: { x: 0, y: 0 } },
			{ id: 2, bounds: { x: 1920, y: 0 } },
		];
		mocks.getSources.mockResolvedValue([electronSource("screen:1:0", "Main", "1")]);

		const sources = await getDesktopSources(uniqueOptions(["screen"]));
		expect(sources[1]).toMatchObject({
			id: "screen:fallback:2",
			originalName: "Screen 2",
			thumbnail: null,
		});

		await expect(
			getDesktopSources(uniqueOptions(["screen"]), { strict: true }),
		).rejects.toThrow("Unable to identify this screen");
	});

	it("turns a capture failure into an empty list, or an error for a strict listing", async () => {
		mocks.getSources.mockRejectedValue(new Error("no permission"));
		vi.spyOn(console, "warn").mockImplementation(() => {});

		await expect(getDesktopSources(uniqueOptions(["window"]))).resolves.toEqual([]);
		await expect(
			getDesktopSources(uniqueOptions(["window"]), { strict: true }),
		).rejects.toThrow("Unable to detect recording sources");
	});
});

describe("window sources", () => {
	it("leaves out Framelo's own windows and keeps other apps' windows", async () => {
		mocks.windowTitles = ["Framelo Editor", "  "];
		mocks.nativeWindows.mockResolvedValue([
			nativeWindow({ id: "window:1", appName: "Framelo", windowTitle: "Something" }),
			nativeWindow({ id: "window:2", appName: "Safari", windowTitle: "Framelo  editor" }),
			nativeWindow({ id: "window:3", appName: "Safari", windowTitle: "Docs" }),
			nativeWindow({ id: "window:4", appName: "Finder", windowTitle: "" }),
		]);

		const sources = await getDesktopSources(uniqueOptions(["window"]));

		expect(sources.map((source) => source.id)).toEqual(["window:3", "window:4"]);
	});

	it("takes thumbnails, display ids and (when asked) icons from the matching Electron source", async () => {
		mocks.getSources.mockResolvedValue([electronSource("window:5", "Docs", "3")]);
		mocks.nativeWindows.mockResolvedValue([
			nativeWindow({ id: "window:5", appName: "Safari", windowTitle: "Docs" }),
			nativeWindow({
				id: "window:6",
				appName: "Notes",
				windowTitle: "List",
				appIcon: "native-icon",
			}),
		]);

		const withIcons = await getDesktopSources(uniqueOptions(["window"], true));
		expect(withIcons).toMatchObject([
			{
				id: "window:5",
				display_id: "3",
				thumbnail: "thumb:window:5",
				appIcon: "icon:window:5",
			},
			{ id: "window:6", display_id: "", thumbnail: null, appIcon: "native-icon" },
		]);

		const withoutIcons = await getDesktopSources(uniqueOptions(["window"], false));
		expect(withoutIcons.map((source) => source.appIcon)).toEqual([null, null]);
	});

	it("falls back to Electron's windows when the native list fails, matching own names loosely", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		mocks.nativeWindows.mockRejectedValue(new Error("helper missing"));
		mocks.getSources.mockResolvedValue([
			electronSource("screen:1:0", "Screen"),
			electronSource("window:1", "Framelo - Recording"),
			electronSource("window:2", "Mail"),
			electronSource("window:3", ""),
		]);

		const sources = await getDesktopSources(uniqueOptions(["window"], true));

		expect(sources).toMatchObject([
			{ id: "window:2", appIcon: "icon:window:2", sourceType: "window" },
			{ id: "window:3" },
		]);
	});
});

describe("listing cache", () => {
	it("reuses a recent identical listing unless the listing is strict", async () => {
		mocks.displays = [{ id: 1, bounds: { x: 0, y: 0 } }];
		mocks.getSources.mockResolvedValue([electronSource("screen:1:0", "Main", "1")]);
		const options = uniqueOptions(["screen", "window"]);

		const first = await getDesktopSources(options);
		const second = await getDesktopSources(options);
		await getDesktopSources(options, { strict: true });

		expect(second).toBe(first);
		expect(mocks.getSources).toHaveBeenCalledTimes(2);
		expect(mocks.getSources).toHaveBeenCalledWith(
			expect.objectContaining({ types: ["screen", "window"] }),
		);
	});
});
