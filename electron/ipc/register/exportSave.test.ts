import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	handlers: new Map<string, (...args: unknown[]) => unknown>(),
	showSaveDialog: vi.fn(),
	moveExportedTempFile: vi.fn(),
}));
vi.mock("electron", () => ({
	app: { getPath: () => "/Users/me/Downloads" },
	BrowserWindow: { fromWebContents: () => null },
	clipboard: {},
	dialog: { showSaveDialog: mocks.showSaveDialog },
	ipcMain: {
		handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
			mocks.handlers.set(channel, handler),
	},
}));
vi.mock("../export/exportFiles", () => ({
	getInMemoryExportTooLargeMessage: () => null,
	isTempPathSafe: () => true,
	moveExportedTempFile: mocks.moveExportedTempFile,
	removeTemporaryExportFile: vi.fn(),
}));
vi.mock("../export/exportStream", () => ({
	isOwnedExportPath: () => true,
	releaseOwnedExportPath: vi.fn(),
	removeEmptyExportSessionDir: vi.fn(),
}));
vi.mock("../export/fileClipboard", () => ({}));
vi.mock("../export/saveDialogFilters", () => ({ getExportSaveDialogFileType: () => ({}) }));
vi.mock("../project/manager", () => ({}));
vi.mock("../recording/backgroundAudioMix", () => ({}));
vi.mock("../../ipcCore/utils", () => ({ approveUserPath: vi.fn() }));

import { registerExportSaveHandlers } from "./exportSave";

let dir: string;
let output: string;
let tempPath: string;

function invoke(channel: string, ...args: unknown[]) {
	return mocks.handlers.get(channel)?.({ sender: {} }, ...args);
}

function writeToPath(target: string) {
	return invoke("write-exported-video-to-path", new TextEncoder().encode("{}").buffer, target);
}

function finalize(outputPath: string | null) {
	return invoke("finalize-exported-video", { tempPath, fileName: "out.mp4", outputPath });
}

function benchLaunch() {
	vi.stubEnv("FRAMELO_SMOKE_EXPORT", "1");
	vi.stubEnv("FRAMELO_SMOKE_EXPORT_OUTPUT", output);
}

beforeEach(async () => {
	vi.clearAllMocks();
	vi.unstubAllEnvs();
	vi.stubEnv("FRAMELO_SMOKE_EXPORT", "");
	vi.stubEnv("FRAMELO_SMOKE_EXPORT_OUTPUT", "");
	dir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-export-save-"));
	output = path.join(dir, "bench", "out.mp4");
	tempPath = path.join(dir, "export.mp4");
	await fs.writeFile(tempPath, "video");
	mocks.handlers.clear();
	registerExportSaveHandlers();
});

afterEach(async () => {
	vi.unstubAllEnvs();
	await fs.rm(dir, { recursive: true, force: true });
});

describe("write-exported-video-to-path", () => {
	it("refuses every path outside a bench launch", async () => {
		const target = path.join(dir, "elsewhere", "file.json");
		expect(await writeToPath(target)).toMatchObject({ success: false, canceled: false });
		await expect(fs.access(path.dirname(target))).rejects.toThrow();
	});

	it("writes only the bench output and its report", async () => {
		benchLaunch();
		const report = `${output}.report.json`;
		expect(await writeToPath(report)).toMatchObject({ success: true, path: report });
		expect(await fs.readFile(report, "utf8")).toBe("{}");

		const sibling = path.join(dir, "bench", "other.json");
		expect(await writeToPath(sibling)).toMatchObject({ success: false });
		expect(await writeToPath(`${output}/../../escape.json`)).toMatchObject({ success: false });
		await expect(fs.access(sibling)).rejects.toThrow();
	});
});

describe("finalize-exported-video", () => {
	it("refuses a renderer-named destination outside a bench launch and keeps the temp", async () => {
		expect(await finalize(path.join(dir, "elsewhere.mp4"))).toMatchObject({
			success: false,
			canceled: false,
		});
		expect(mocks.moveExportedTempFile).not.toHaveBeenCalled();
		expect(mocks.showSaveDialog).not.toHaveBeenCalled();
		await expect(fs.access(tempPath)).resolves.toBeUndefined();
	});

	it("moves a bench export to the bench output", async () => {
		benchLaunch();
		expect(await finalize(output)).toMatchObject({ success: true, path: output });
		expect(mocks.moveExportedTempFile).toHaveBeenCalledWith(tempPath, output);
	});

	it("asks where to save when no destination is named", async () => {
		const chosen = path.join(dir, "chosen.mp4");
		mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: chosen });
		expect(await finalize(null)).toMatchObject({ success: true, path: chosen });
		expect(mocks.moveExportedTempFile).toHaveBeenCalledWith(tempPath, chosen);
	});
});
