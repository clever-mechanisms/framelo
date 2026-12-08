import { describe, expect, it } from "vitest";
import {
	getProjectFileExtension,
	hasProjectFileExtension,
	PROJECT_FILE_EXTENSION,
	PROJECT_FILE_EXTENSIONS,
	stripProjectFileExtension,
} from "./projectFileExtension";

describe("project file extensions", () => {
	it("saves new projects as .frame and still opens legacy .framelo projects", () => {
		expect(PROJECT_FILE_EXTENSION).toBe("frame");
		expect(PROJECT_FILE_EXTENSIONS).toEqual(["frame", "framelo"]);
	});

	it("recognizes both extensions in any case", () => {
		expect(getProjectFileExtension("/p/demo.frame")).toBe("frame");
		expect(getProjectFileExtension("/p/demo.framelo")).toBe("framelo");
		expect(getProjectFileExtension("/p/Demo.FRAME")).toBe("frame");
		expect(getProjectFileExtension("Demo.Framelo")).toBe("framelo");
		expect(hasProjectFileExtension("/p/my.trip.frame")).toBe(true);
	});

	it("ignores the files Framelo writes next to projects and recordings", () => {
		for (const name of [
			"/p/demo.frame.preview.png",
			"/p/demo.framelo.preview.png",
			"/p/demo.frame.bak",
			"/p/recording-1.framelo-capture.json",
			"/p/recording-1.framelo-session.json",
			"/p/.framelo-new-1234.tmp",
			"/p/.frame",
			"/p/.framelo",
			"/p/demo.frames",
			"/p/demo.json",
			"/p.frame/demo",
			"",
		]) {
			expect(hasProjectFileExtension(name), name).toBe(false);
		}
	});

	it("strips only a project extension", () => {
		expect(stripProjectFileExtension("Demo.frame")).toBe("Demo");
		expect(stripProjectFileExtension("Demo.FRAMELO")).toBe("Demo");
		expect(stripProjectFileExtension("my.trip.frame")).toBe("my.trip");
		expect(stripProjectFileExtension("Demo.framelo.frame")).toBe("Demo.framelo");
		expect(stripProjectFileExtension("Demo.json")).toBe("Demo.json");
		expect(stripProjectFileExtension("Frame")).toBe("Frame");
	});
});
