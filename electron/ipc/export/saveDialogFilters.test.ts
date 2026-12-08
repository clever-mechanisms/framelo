import { describe, expect, it } from "vitest";
import { getExportSaveDialogFileType } from "./saveDialogFilters";

describe("getExportSaveDialogFileType", () => {
	it("offers the GIF file type for GIF exports", () => {
		expect(getExportSaveDialogFileType("export-1.gif")).toEqual({
			title: "Save Exported GIF",
			filters: [{ name: "GIF Image", extensions: ["gif"] }],
		});
		expect(getExportSaveDialogFileType("CLIP.GIF").filters[0].extensions).toEqual(["gif"]);
	});

	it("keeps MP4 for everything else", () => {
		expect(getExportSaveDialogFileType("export-1.mp4")).toEqual({
			title: "Save Exported Video",
			filters: [{ name: "MP4 Video", extensions: ["mp4"] }],
		});
		expect(getExportSaveDialogFileType("gif.mp4").filters[0].extensions).toEqual(["mp4"]);
	});
});
