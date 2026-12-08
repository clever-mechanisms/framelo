import { describe, expect, it } from "vitest";
import { getSystemBinaryCandidates } from "./systemBinaries";

describe("getSystemBinaryCandidates", () => {
	it("lists fixed absolute install locations, name by name", () => {
		expect(getSystemBinaryCandidates(["whisper-cli", "whisper"])).toEqual([
			"/opt/homebrew/bin/whisper-cli",
			"/usr/local/bin/whisper-cli",
			"/opt/local/bin/whisper-cli",
			"/usr/bin/whisper-cli",
			"/opt/homebrew/bin/whisper",
			"/usr/local/bin/whisper",
			"/opt/local/bin/whisper",
			"/usr/bin/whisper",
		]);
	});

	it("does not depend on PATH", () => {
		const originalPath = process.env.PATH;
		process.env.PATH = "/tmp/untrusted-bin";
		try {
			expect(getSystemBinaryCandidates(["ffmpeg"])).toEqual([
				"/opt/homebrew/bin/ffmpeg",
				"/usr/local/bin/ffmpeg",
				"/opt/local/bin/ffmpeg",
				"/usr/bin/ffmpeg",
			]);
		} finally {
			process.env.PATH = originalPath;
		}
	});
});
