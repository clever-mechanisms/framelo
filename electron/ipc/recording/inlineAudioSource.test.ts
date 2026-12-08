import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasInlineMicrophoneAudio, INLINE_MICROPHONE_AUDIO_COMMENT } from "./inlineAudioSource";

const ffmpegPath = (() => {
	try {
		const resolved = createRequire(import.meta.url)("ffmpeg-static");
		return typeof resolved === "string" && existsSync(resolved) ? resolved : null;
	} catch {
		return null;
	}
})();

describe.skipIf(!ffmpegPath)("hasInlineMicrophoneAudio", () => {
	let directory: string;

	const makeVideo = (name: string, extraArgs: string[]) => {
		const file = join(directory, name);
		execFileSync(ffmpegPath as string, [
			"-v",
			"error",
			"-f",
			"lavfi",
			"-i",
			"color=c=black:s=64x64:r=30:d=1",
			"-f",
			"lavfi",
			"-i",
			"sine=f=440:r=48000:d=1",
			"-c:v",
			"libx264",
			"-c:a",
			"aac",
			...extraArgs,
			file,
		]);
		return file;
	};

	beforeAll(() => {
		directory = mkdtempSync(join(tmpdir(), "framelo-inline-audio-"));
	});
	afterAll(() => {
		rmSync(directory, { recursive: true, force: true });
	});

	it("recognizes the capture helper's microphone comment", async () => {
		const file = makeVideo("mic.mp4", [
			"-metadata",
			`comment=${INLINE_MICROPHONE_AUDIO_COMMENT}`,
		]);
		await expect(hasInlineMicrophoneAudio(file)).resolves.toBe(true);
	});

	it("keeps recognizing it after a crash-recovery remux and in fragmented files", async () => {
		const source = makeVideo("source.mp4", [
			"-metadata",
			`comment=${INLINE_MICROPHONE_AUDIO_COMMENT}`,
			"-movflags",
			"frag_keyframe+empty_moov",
		]);
		await expect(hasInlineMicrophoneAudio(source)).resolves.toBe(true);
		const remuxed = join(directory, "remuxed.mp4");
		execFileSync(ffmpegPath as string, ["-v", "error", "-i", source, "-c", "copy", remuxed]);
		await expect(hasInlineMicrophoneAudio(remuxed)).resolves.toBe(true);
	});

	it("is false for recordings without it, other comments and unreadable files", async () => {
		await expect(hasInlineMicrophoneAudio(makeVideo("plain.mp4", []))).resolves.toBe(false);
		await expect(
			hasInlineMicrophoneAudio(makeVideo("other.mp4", ["-metadata", "comment=microphone"])),
		).resolves.toBe(false);
		const garbage = join(directory, "garbage.mp4");
		writeFileSync(garbage, "not an mp4");
		await expect(hasInlineMicrophoneAudio(garbage)).resolves.toBe(false);
		await expect(hasInlineMicrophoneAudio(join(directory, "missing.mp4"))).resolves.toBe(false);
	});

	it("recognizes a direct ISO user-data ©cmt box inside moov/udta", async () => {
		const box = (type: string, payload: Buffer) => {
			const header = Buffer.alloc(8);
			header.writeUInt32BE(8 + payload.length, 0);
			header.write(type, 4, 4, "latin1");
			return Buffer.concat([header, payload]);
		};
		const isoTagged = join(directory, "iso-udta.mp4");
		writeFileSync(
			isoTagged,
			Buffer.concat([
				box("ftyp", Buffer.from("isom\0\0\0\0isom")),
				box(
					"moov",
					box("udta", box("©cmt", Buffer.from(INLINE_MICROPHONE_AUDIO_COMMENT, "utf8"))),
				),
			]),
		);
		await expect(hasInlineMicrophoneAudio(isoTagged)).resolves.toBe(true);

		const isoOther = join(directory, "iso-udta-other.mp4");
		writeFileSync(
			isoOther,
			Buffer.concat([
				box("ftyp", Buffer.from("isom\0\0\0\0isom")),
				box("moov", box("udta", box("©cmt", Buffer.from("other-comment", "utf8")))),
			]),
		);
		await expect(hasInlineMicrophoneAudio(isoOther)).resolves.toBe(false);
	});
});
