import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	analyzeVisionFrames,
	cancelVisionAnalysis,
	resolveVisionAnalyzerBinaryPath,
} from "./visionAnalyze";

const app = vi.hoisted(() => ({ isPackaged: true, getAppPath: vi.fn(), getPath: vi.fn() }));
vi.mock("electron", () => ({ app }));
vi.mock("../paths/binaries", () => ({
	getPrebundledNativeHelperPath: () => path.join(app.getAppPath(), "bundled"),
}));
const dirs: string[] = [];
async function testDir() {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "vision-test-"));
	dirs.push(dir);
	return dir;
}
afterEach(async () => {
	await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
	app.isPackaged = true;
});

const request = { frames: [{ id: "first", timeMs: 123, imageBytes: new Uint8Array([9, 8]) }] };
const deps = { platform: "darwin" as const, resolveBinary: async () => "/test/analyzer" };
const rect = { x: -0.5, y: 0.25, width: 3, height: 0.9 };
const frame = {
	width: 320,
	height: 180,
	textBlocks: [{ text: "Export", confidence: 2, rect }],
	rectangles: [{ confidence: 0.7, rect }],
};
function reply(frames = [frame]) {
	return { code: 0, stdout: JSON.stringify({ version: 1, frames }) };
}

describe("Vision analysis", () => {
	it("reports unsupported platforms before resolving a helper", async () => {
		const resolveBinary = vi.fn();
		expect(
			await analyzeVisionFrames(request, { platform: "linux", resolveBinary }),
		).toMatchObject({ available: false, reason: "unsupported-platform", frames: [] });
		expect(resolveBinary).not.toHaveBeenCalled();
	});

	it("resolves a packaged executable and reports a missing one", async () => {
		const dir = await testDir();
		app.getAppPath.mockReturnValue(dir);
		expect(await analyzeVisionFrames(request, { platform: "darwin" })).toMatchObject({
			available: false,
			reason: "binary-unavailable",
		});
		const file = path.join(dir, "bundled");
		await fs.writeFile(file, "", { mode: 0o700 });
		expect(await resolveVisionAnalyzerBinaryPath()).toBe(file);
	});

	it("uses an up-to-date cached dev binary when the prebundle is stale", async () => {
		const dir = await testDir();
		app.isPackaged = false;
		app.getAppPath.mockReturnValue(dir);
		app.getPath.mockReturnValue(dir);
		const source = path.join(dir, "electron/native/VisionAnalyzer");
		await fs.mkdir(source, { recursive: true });
		await fs.writeFile(path.join(source, "main.swift"), "");
		await fs.mkdir(path.join(dir, "native-tools"));
		const cached = path.join(dir, "native-tools/framelo-vision-analyzer");
		await fs.writeFile(cached, "", { mode: 0o700 });
		const future = new Date(Date.now() + 60000);
		await fs.utimes(cached, future, future);
		const bundle = path.join(dir, "bundled");
		await fs.writeFile(bundle, "", { mode: 0o700 });
		await fs.utimes(bundle, 1, 1);
		expect(await resolveVisionAnalyzerBinaryPath()).toBe(cached);
		await fs.utimes(bundle, future, future);
		expect(await resolveVisionAnalyzerBinaryPath()).toBe(bundle);
	});

	it("writes both image formats, clamps boxes and maps frames in input order", async () => {
		let dir = "";
		const frames = [
			...request.frames,
			{ id: "two", timeMs: 222, imageDataUrl: "data:image/jpeg;base64,AQI=" },
		];
		const result = await analyzeVisionFrames(
			{ frames, fast: true, maxRects: 120, minConfidence: -1 },
			{
				...deps,
				run: async (_, args) => {
					const files = args.slice(args.indexOf("--") + 1);
					dir = path.dirname(files[0]);
					expect(args).toContain("--fast");
					expect(args[args.indexOf("--max-rects") + 1]).toBe("64");
					expect(args[args.indexOf("--min-confidence") + 1]).toBe("0");
					expect(await fs.readFile(files[0])).toEqual(Buffer.from([9, 8]));
					expect(await fs.readFile(files[1])).toEqual(Buffer.from([1, 2]));
					return reply([frame, frame]);
				},
			},
		);
		expect(result.success).toBe(true);
		expect(result.frames.map((f) => [f.id, f.timeMs])).toEqual([
			["first", 123],
			["two", 222],
		]);
		const box = { x: 0, y: 0.25, width: 1, height: 0.75 };
		expect(result.frames[0].textBlocks[0]).toEqual({
			text: "Export",
			confidence: 1,
			rect: box,
		});
		expect(result.frames[0].rectangles[0].rect).toEqual(box);
		await expect(fs.stat(dir)).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("verifies file paths and preserves caller-owned images", async () => {
		const filePath = path.join(await testDir(), "source.png");
		const frames = [{ timeMs: 0, filePath }];
		const run = vi.fn(async () => reply());
		expect(await analyzeVisionFrames({ frames }, { ...deps, run })).toMatchObject({
			reason: "invalid-input",
		});
		expect(run).not.toHaveBeenCalled();
		await fs.writeFile(filePath, "source");
		expect((await analyzeVisionFrames({ frames }, { ...deps, run })).success).toBe(true);
		expect(await fs.readFile(filePath, "utf8")).toBe("source");
	});

	it.each([
		{ frames: [] },
		{ frames: Array(25).fill(request.frames[0]) },
		{ frames: [{ timeMs: 0, imageDataUrl: "not base64" }] },
	])("rejects invalid input", async ({ frames }) => {
		expect(await analyzeVisionFrames({ frames }, deps)).toMatchObject({
			reason: "invalid-input",
		});
	});

	it.each([
		{ code: 0, stdout: "{" },
		{ code: 2, stdout: "", error: "usage" },
		{ code: 0, stdout: '{"version":1,"frames":[]}' },
	])("cleans up after malformed output and failed exits", async (output) => {
		let file = "";
		const result = await analyzeVisionFrames(request, {
			...deps,
			run: async (_, args) => {
				file = args.at(-1) ?? "";
				return output;
			},
		});
		expect(result).toMatchObject({ success: false, available: true, reason: "failed" });
		await expect(fs.stat(path.dirname(file))).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("preserves frame diagnostics when every frame fails", async () => {
		const run = async () => ({
			code: 1,
			stdout: JSON.stringify({ version: 1, frames: [{ ...frame, error: "Invalid image." }] }),
			error: "All frames failed.",
		});
		expect(await analyzeVisionFrames(request, { ...deps, run })).toMatchObject({
			success: false,
			reason: "failed",
			frames: [{ id: "first", error: "Invalid image." }],
		});
	});

	it.each([
		"timeout",
		"canceled",
	] as const)("terminates the child and removes its frame on %s", async (reason) => {
		const dir = await testDir();
		const marker = path.join(dir, "ready");
		const binary = path.join(dir, "helper");
		await fs.writeFile(
			binary,
			[
				"#!" + process.execPath,
				'process.on("SIGTERM", () => {});',
				'require("node:fs").writeFileSync(' +
					JSON.stringify(marker) +
					",process.argv.at(-1));",
				"setInterval(() => {}, 60000);",
			].join("\n"),
			{ mode: 0o700 },
		);
		const pending = analyzeVisionFrames(
			{ ...request, requestId: "job", timeoutMs: reason === "timeout" ? 1 : 10000 },
			{ ...deps, resolveBinary: async () => binary },
		);
		await vi.waitFor(async () =>
			expect(await fs.readFile(marker, "utf8")).toContain("framelo-vision-"),
		);
		if (reason === "canceled") expect(cancelVisionAnalysis("job").canceled).toBe(true);
		const result = await pending;
		expect(result).toMatchObject({ success: false, reason, available: true, frames: [] });
		if (reason === "canceled") expect(result.canceled).toBe(true);
		expect(cancelVisionAnalysis("job").canceled).toBe(false);
		await expect(
			fs.stat(path.dirname(await fs.readFile(marker, "utf8"))),
		).rejects.toMatchObject({ code: "ENOENT" });
	});

	it("bounds simultaneous jobs and cancels while locating the binary", async () => {
		const slow = { ...deps, resolveBinary: () => new Promise<string>(() => {}) };
		const pending = ["a", "b"].map((requestId) =>
			analyzeVisionFrames({ ...request, requestId }, slow),
		);
		try {
			expect(await analyzeVisionFrames({ ...request, requestId: "a" }, slow)).toMatchObject({
				reason: "invalid-input",
			});
			expect(await analyzeVisionFrames(request, slow)).toMatchObject({ reason: "failed" });
		} finally {
			for (const id of ["a", "b"]) cancelVisionAnalysis(id);
		}
		expect((await Promise.all(pending)).every((r) => r.canceled)).toBe(true);
	});
});
