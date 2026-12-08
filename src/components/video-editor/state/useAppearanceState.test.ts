import { describe, expect, it } from "vitest";
import { getResolvedWebcamVideoUrl } from "./useAppearanceState";

describe("getResolvedWebcamVideoUrl", () => {
	const resolved = { sourcePath: "/a.mov", url: "http://127.0.0.1/video?path=a" };

	it("gives the URL resolved for the current webcam source", () => {
		expect(getResolvedWebcamVideoUrl(resolved, "/a.mov")).toBe(resolved.url);
	});

	it("shows nothing while a new source is still resolving, not the previous webcam", () => {
		expect(getResolvedWebcamVideoUrl(resolved, "/b.mov")).toBeNull();
		expect(getResolvedWebcamVideoUrl(resolved, null)).toBeNull();
		expect(getResolvedWebcamVideoUrl(null, "/a.mov")).toBeNull();
	});
});
