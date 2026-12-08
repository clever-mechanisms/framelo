import { describe, expect, it } from "vitest";

import {
	getAudioResourceCacheScope,
	getAudioResourceVersionKey,
	getVersionedAudioResourceUrl,
	isAudioResourceLoadCurrent,
} from "./audioResourceVersion";

describe("getAudioResourceVersionKey", () => {
	it("changes identity when a finalized companion replaces a partial file at the same path", () => {
		const audioPath = "/Users/me/Framelo/recording.mic.wav";

		expect(getAudioResourceVersionKey(audioPath, 0)).not.toBe(
			getAudioResourceVersionKey(audioPath, 1),
		);
	});

	it("is stable for rerenders within the same finalization version", () => {
		const audioPath = "/Users/me/Framelo/recording.mic.wav";

		expect(getAudioResourceVersionKey(audioPath, 3)).toBe(
			getAudioResourceVersionKey(audioPath, 3),
		);
	});

	it("keeps an in-flight load valid across rerenders and rejects an older version", () => {
		const audioPath = "/Users/me/Framelo/recording.mic.wav";
		const versionOne = getAudioResourceVersionKey(audioPath, 1);
		const versionTwo = getAudioResourceVersionKey(audioPath, 2);
		const resources = new Map([[audioPath, versionOne]]);

		expect(isAudioResourceLoadCurrent(resources, audioPath, versionOne)).toBe(true);
		resources.set(audioPath, versionTwo);
		expect(isAudioResourceLoadCurrent(resources, audioPath, versionOne)).toBe(false);
	});

	it("cache-busts only the trusted loopback media URL after finalization", () => {
		const localUrl =
			"http://127.0.0.1:43123/video?path=%2FUsers%2Fme%2FFramelo%2Frecording.mic.wav";
		const versionedUrl = new URL(getVersionedAudioResourceUrl(localUrl, 2));

		expect(versionedUrl.searchParams.get("path")).toBe("/Users/me/Framelo/recording.mic.wav");
		expect(versionedUrl.searchParams.get("frameloAudioVersion")).toBe("2");
		expect(getVersionedAudioResourceUrl("https://cdn.example/audio.wav?sig=abc", 2)).toBe(
			"https://cdn.example/audio.wav?sig=abc",
		);
	});

	it("cache-busts and scopes media protocol URLs like loopback ones", () => {
		const localUrl = "framelo-media://local/video?path=%2Ftmp%2Frecording.mic.wav";
		const versionedUrl = getVersionedAudioResourceUrl(localUrl, 3);
		const parsed = new URL(versionedUrl);

		expect(parsed.protocol).toBe("framelo-media:");
		expect(parsed.searchParams.get("path")).toBe("/tmp/recording.mic.wav");
		expect(parsed.searchParams.get("frameloAudioVersion")).toBe("3");
		expect(getAudioResourceCacheScope(versionedUrl)).toBe(localUrl);
	});

	it("uses one cache scope for every version of a loopback resource", () => {
		const baseUrl =
			"http://127.0.0.1:43123/video?path=%2FUsers%2Fme%2FFramelo%2Frecording.mic.wav";
		const versionedUrl = `${baseUrl}&frameloAudioVersion=4`;

		expect(getAudioResourceCacheScope(versionedUrl)).toBe(baseUrl);
		expect(
			getAudioResourceCacheScope(
				"https://cdn.example/audio.wav?frameloAudioVersion=4&sig=abc",
			),
		).toBe("https://cdn.example/audio.wav?frameloAudioVersion=4&sig=abc");
	});
});
