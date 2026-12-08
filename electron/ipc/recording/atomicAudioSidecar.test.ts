import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { writeAtomicAudioSidecar } from "./atomicAudioSidecar";

it("keeps partial data undiscoverable until conversion finishes", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-atomic-audio-"));
	const final = path.join(dir, "recording.mic.wav");
	try {
		await writeAtomicAudioSidecar(final, async (staging) => {
			await fs.writeFile(staging, "first 80 seconds");
			await expect(fs.stat(final)).rejects.toMatchObject({ code: "ENOENT" });
			await fs.appendFile(staging, " plus the remaining 14 minutes");
		});
		expect(await fs.readFile(final, "utf8")).toBe(
			"first 80 seconds plus the remaining 14 minutes",
		);
		expect(await fs.readdir(dir)).toEqual(["recording.mic.wav"]);
	} finally {
		await fs.rm(final, { force: true });
		await fs.rmdir(dir);
	}
});

it("does not destroy a previous complete sidecar when conversion fails", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-atomic-audio-"));
	const final = path.join(dir, "recording.mic.wav");
	try {
		await fs.writeFile(final, "complete recording");
		await expect(
			writeAtomicAudioSidecar(final, async (staging) => {
				await fs.writeFile(staging, "partial");
				throw new Error("encoder failed");
			}),
		).rejects.toThrow("encoder failed");
		expect(await fs.readFile(final, "utf8")).toBe("complete recording");
		expect(await fs.readdir(dir)).toEqual(["recording.mic.wav"]);
	} finally {
		await fs.rm(final, { force: true });
		await fs.rmdir(dir);
	}
});

it("does not publish audio when timing metadata cannot be replaced", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-atomic-audio-"));
	const final = path.join(dir, "recording.mic.wav");
	try {
		await fs.writeFile(final, "previous audio");
		await fs.mkdir(`${final}.json`);
		await expect(
			writeAtomicAudioSidecar(final, (staging) => fs.writeFile(staging, "replacement"), {
				startDelayMs: 250,
			}),
		).rejects.toBeDefined();
		expect(await fs.readFile(final, "utf8")).toBe("previous audio");
		expect((await fs.readdir(dir)).sort()).toEqual([
			"recording.mic.wav",
			"recording.mic.wav.json",
		]);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
});

it.each([
	false,
	true,
])("rolls back timing when audio publication fails (previous metadata: %s)", async (existingMetadata) => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-atomic-audio-"));
	const final = path.join(dir, "recording.mic.wav");
	try {
		// A directory makes the real filesystem reject the final audio rename.
		await fs.mkdir(final);
		if (existingMetadata) await fs.writeFile(`${final}.json`, '{"startDelayMs":125}');
		await expect(
			writeAtomicAudioSidecar(final, (staging) => fs.writeFile(staging, "replacement"), {
				startDelayMs: 250,
			}),
		).rejects.toBeDefined();
		if (existingMetadata) {
			expect(await fs.readFile(`${final}.json`, "utf8")).toBe('{"startDelayMs":125}');
		} else {
			await expect(fs.stat(`${final}.json`)).rejects.toMatchObject({ code: "ENOENT" });
		}
		expect((await fs.readdir(dir)).sort()).toEqual(
			existingMetadata
				? ["recording.mic.wav", "recording.mic.wav.json"]
				: ["recording.mic.wav"],
		);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
});

it("keeps previous audio and timing on encode failure, and clears stale timing on success", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-atomic-audio-"));
	const final = path.join(dir, "recording.mic.wav");
	try {
		await fs.writeFile(final, "previous audio");
		await fs.writeFile(`${final}.json`, '{"startDelayMs":125}');
		await expect(
			writeAtomicAudioSidecar(
				final,
				async () => {
					throw new Error("encode failed");
				},
				{ startDelayMs: 250 },
			),
		).rejects.toThrow("encode failed");
		expect(await fs.readFile(final, "utf8")).toBe("previous audio");
		expect(await fs.readFile(`${final}.json`, "utf8")).toBe('{"startDelayMs":125}');
		await writeAtomicAudioSidecar(final, (staging) => fs.writeFile(staging, "replacement"), {});
		expect(await fs.readFile(final, "utf8")).toBe("replacement");
		expect(JSON.parse(await fs.readFile(`${final}.json`, "utf8"))).toEqual({});
		expect((await fs.readdir(dir)).sort()).toEqual([
			"recording.mic.wav",
			"recording.mic.wav.json",
		]);
	} finally {
		await fs.rm(dir, { recursive: true, force: true });
	}
});

it("retains recoverable old timing if the filesystem also rejects rollback", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-atomic-audio-"));
	const final = path.join(dir, "recording.mic.wav");
	const originalRename = fs.rename.bind(fs);
	const rename = vi.spyOn(fs, "rename").mockImplementation(async (source, destination) => {
		if (String(source).endsWith(".previous.json")) throw new Error("rollback denied");
		return originalRename(source, destination);
	});
	try {
		await fs.mkdir(final);
		await fs.writeFile(`${final}.json`, '{"startDelayMs":125}');
		await expect(
			writeAtomicAudioSidecar(final, (staging) => fs.writeFile(staging, "new audio"), {
				startDelayMs: 250,
			}),
		).rejects.toThrow("previous metadata backup:");
		const files = await fs.readdir(dir);
		const backups = files.filter((name) => name.endsWith(".previous.json"));
		expect(backups).toHaveLength(1);
		expect(await fs.readFile(path.join(dir, backups[0]), "utf8")).toBe('{"startDelayMs":125}');
		expect(files).toHaveLength(3);
	} finally {
		rename.mockRestore();
		await fs.rm(dir, { recursive: true, force: true });
	}
});
