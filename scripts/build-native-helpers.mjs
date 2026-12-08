import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { chmod, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MACOS_TOOLS } from "./tool-paths.mjs";

const projectRoot = process.cwd();
const nativeRoot = path.join(projectRoot, "electron", "native");
const moduleCacheRoot = path.join(os.tmpdir(), "framelo-swift-module-cache");

if (process.platform !== "darwin") {
	console.log("[build-native-helpers] Skipping: host platform is not macOS.");
	process.exit(0);
}

function getTargetConfigs() {
	return [
		{
			archTag: "darwin-arm64",
			swiftTarget: "arm64-apple-macos14.0",
		},
		{
			archTag: "darwin-x64",
			swiftTarget: "x86_64-apple-macos14.0",
		},
	];
}

// A source is one Swift file or a directory whose `.swift` files make up the helper.
const helpers = [
	{ source: "VisionAnalyzer", output: "framelo-vision-analyzer" },
	{
		source: "ScreenCaptureKitRecorder",
		output: "framelo-screencapturekit-helper",
	},
	{
		source: "ScreenCaptureKitWindowList.swift",
		output: "framelo-window-list",
	},
	{
		source: "NativeCursorMonitor",
		output: "framelo-native-cursor-monitor",
	},
];

/** The file itself, or every `.swift` file in the directory, sorted (as `electron/ipc/paths/binaries.ts`). */
function listSwiftSources(sourcePath) {
	if (!statSync(sourcePath).isDirectory()) return [sourcePath];
	return readdirSync(sourcePath)
		.filter((name) => name.endsWith(".swift"))
		.sort((a, b) => a.localeCompare(b))
		.map((name) => path.join(sourcePath, name));
}

const swiftcCheck = spawnSync(MACOS_TOOLS.xcrun, ["swiftc", "--version"], { encoding: "utf8" });
if (swiftcCheck.status !== 0) {
	const details = [swiftcCheck.stderr, swiftcCheck.stdout].filter(Boolean).join("\n").trim();
	throw new Error(details || "swiftc is unavailable; install Xcode Command Line Tools.");
}

for (const target of getTargetConfigs()) {
	const outputDir = path.join(nativeRoot, "bin", target.archTag);
	await mkdir(outputDir, { recursive: true });

	for (const helper of helpers) {
		const sources = listSwiftSources(path.join(nativeRoot, helper.source));
		const outputPath = path.join(outputDir, helper.output);

		// `-wmo` optimises a helper's files as one unit, as a single-file helper always was.
		const result = spawnSync(
			MACOS_TOOLS.xcrun,
			["swiftc", "-O", "-wmo", "-target", target.swiftTarget, ...sources, "-o", outputPath],
			{
				encoding: "utf8",
				env: {
					...process.env,
					CLANG_MODULE_CACHE_PATH: path.join(moduleCacheRoot, "clang"),
					SWIFT_MODULECACHE_PATH: path.join(moduleCacheRoot, "swift"),
				},
				timeout: 120000,
			},
		);

		if (result.status !== 0) {
			const details = [result.stderr, result.stdout].filter(Boolean).join("\n").trim();
			throw new Error(details || `Failed to compile ${helper.source} for ${target.archTag}`);
		}

		await chmod(outputPath, 0o755);
		console.log(
			`[build-native-helpers] Built ${helper.output} (${target.archTag}) -> ${outputPath}`,
		);
	}
}
