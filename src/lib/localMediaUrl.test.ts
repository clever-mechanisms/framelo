import { describe, expect, it } from "vitest";
import {
	buildLocalMediaUrl,
	getLocalMediaCrossOrigin,
	getLocalMediaServerPath,
	isLocalMediaProtocolUrl,
	parseLocalMediaUrl,
} from "./localMediaUrl";

describe("local media URLs", () => {
	it("builds protocol URLs that map back to the file path", () => {
		const url = buildLocalMediaUrl("/tmp/my clip #2.mp4");

		expect(url).toBe("framelo-media://local/video?path=%2Ftmp%2Fmy%20clip%20%232.mp4");
		expect(isLocalMediaProtocolUrl(url)).toBe(true);
		expect(getLocalMediaServerPath(url)).toBe("/tmp/my clip #2.mp4");
	});

	it("still maps legacy loopback server URLs from old projects", () => {
		const legacy = "http://127.0.0.1:43123/video?path=%2Ftmp%2Fclip.mp4";

		expect(getLocalMediaServerPath(legacy)).toBe("/tmp/clip.mp4");
		expect(getLocalMediaServerPath("http://localhost:5000/video?path=%2Ftmp%2Fclip.mp4")).toBe(
			"/tmp/clip.mp4",
		);
		expect(isLocalMediaProtocolUrl(legacy)).toBe(false);
	});

	it("ignores remote, malformed and relative-path URLs", () => {
		expect(
			getLocalMediaServerPath("https://example.com/video?path=%2Ftmp%2Fclip.mp4"),
		).toBeNull();
		expect(
			getLocalMediaServerPath("framelo-media://other/video?path=%2Ftmp%2Fclip.mp4"),
		).toBeNull();
		expect(
			getLocalMediaServerPath("framelo-media://local/thumb?path=%2Ftmp%2Fclip.mp4"),
		).toBeNull();
		expect(getLocalMediaServerPath("framelo-media://local/video?path=clip.mp4")).toBeNull();
		expect(getLocalMediaServerPath("/tmp/clip.mp4")).toBeNull();
		expect(parseLocalMediaUrl("not a url")).toBeNull();
	});

	it("requests CORS-mode loads only for protocol URLs", () => {
		expect(getLocalMediaCrossOrigin(buildLocalMediaUrl("/tmp/clip.mp4"))).toBe("anonymous");
		expect(getLocalMediaCrossOrigin("file:///tmp/clip.mp4")).toBeUndefined();
		expect(getLocalMediaCrossOrigin("blob:http://localhost/abc")).toBeUndefined();
		expect(
			getLocalMediaCrossOrigin("http://127.0.0.1:43123/video?path=%2Ftmp%2Fa.mp4"),
		).toBeUndefined();
		expect(getLocalMediaCrossOrigin(null)).toBeUndefined();
	});
});
