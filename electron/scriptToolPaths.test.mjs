import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	findInstalledTool,
	isExecutableFile,
	MACOS_TOOLS,
	requireInstalledTool,
} from "../scripts/tool-paths.mjs";

describe("build script tool paths", () => {
	const originalPath = process.env.PATH;

	afterEach(() => {
		process.env.PATH = originalPath;
	});

	it("names macOS tools by absolute path", () => {
		for (const toolPath of Object.values(MACOS_TOOLS)) {
			expect(path.isAbsolute(toolPath)).toBe(true);
		}
	});

	it("looks in Homebrew's directories, Apple silicon first, then the extra candidates", () => {
		const probed = [];
		const found = findInstalledTool("cmake", {
			extraCandidates: ["/Applications/CMake.app/Contents/bin/cmake"],
			isExecutable: (candidate) => {
				probed.push(candidate);
				return candidate.startsWith("/usr/local/");
			},
		});

		expect(found).toBe("/usr/local/bin/cmake");
		expect(probed).toEqual(["/opt/homebrew/bin/cmake", "/usr/local/bin/cmake"]);

		const fromApp = findInstalledTool("cmake", {
			extraCandidates: ["/Applications/CMake.app/Contents/bin/cmake"],
			isExecutable: (candidate) => candidate.startsWith("/Applications/"),
		});
		expect(fromApp).toBe("/Applications/CMake.app/Contents/bin/cmake");
	});

	it("ignores PATH", () => {
		const bin = mkdtempSync(path.join(tmpdir(), "framelo-tool-paths-"));
		try {
			const onPath = path.join(bin, "cmake");
			writeFileSync(onPath, "#!/bin/sh\n");
			chmodSync(onPath, 0o755);
			process.env.PATH = bin;

			const probed = [];
			findInstalledTool("cmake", {
				isExecutable: (candidate) => {
					probed.push(candidate);
					return false;
				},
			});
			expect(probed).not.toContain(onPath);
			expect(isExecutableFile(onPath)).toBe(true);
		} finally {
			rmSync(bin, { recursive: true, force: true });
		}
	});

	it("only accepts executable files", () => {
		const dir = mkdtempSync(path.join(tmpdir(), "framelo-tool-paths-"));
		try {
			const plain = path.join(dir, "plain");
			writeFileSync(plain, "x");
			chmodSync(plain, 0o644);

			expect(isExecutableFile(plain)).toBe(false);
			expect(isExecutableFile(dir)).toBe(false);
			expect(isExecutableFile(path.join(dir, "missing"))).toBe(false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("prefers an absolute <TOOL>_PATH override and ignores a relative one", () => {
		const previous = process.env.CMAKE_PATH;
		try {
			process.env.CMAKE_PATH = "/opt/tools/cmake";
			expect(findInstalledTool("cmake", { isExecutable: () => true })).toBe(
				"/opt/tools/cmake",
			);
			process.env.CMAKE_PATH = "bin/cmake";
			expect(findInstalledTool("cmake", { isExecutable: () => true })).toBe(
				"/opt/homebrew/bin/cmake",
			);
		} finally {
			if (previous === undefined) delete process.env.CMAKE_PATH;
			else process.env.CMAKE_PATH = previous;
		}
	});

	it("explains where it looked when a tool is missing", () => {
		expect(() => requireInstalledTool("ffmpeg", { isExecutable: () => false })).toThrow(
			"ffmpeg was not found in /opt/homebrew/bin, /usr/local/bin, /opt/local/bin. Install it with `brew install ffmpeg`, or set FFMPEG_PATH to its absolute path.",
		);
		expect(requireInstalledTool("ffmpeg", { isExecutable: () => true })).toBe(
			"/opt/homebrew/bin/ffmpeg",
		);
	});
});
