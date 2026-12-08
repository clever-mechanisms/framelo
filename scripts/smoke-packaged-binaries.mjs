import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
	collectMinMacOSVersionErrors,
	parseOtoolMinMacOSVersions,
} from "./macos-distribution-policy.mjs";
import { MACOS_TOOLS } from "./tool-paths.mjs";

const MAX_MACOS_MINOS = "14.0";

const projectRoot = process.cwd();
const releaseRoot = path.join(projectRoot, "release");
const packageJson = JSON.parse(readFileSync(path.join(projectRoot, "package.json"), "utf8"));
const productName = packageJson.productName ?? packageJson.name ?? "Framelo";
const packageName = packageJson.name ?? "framelo";

function relativePath(filePath) {
	return path.relative(projectRoot, filePath).replaceAll("\\", "/");
}

function fail(message) {
	throw new Error(`[packaged-smoke] ${message}`);
}

function assertFile(filePath, label, { executable = false } = {}) {
	if (!existsSync(filePath)) {
		fail(`${label} is missing at ${relativePath(filePath)}`);
	}

	if (!statSync(filePath).isFile()) {
		fail(`${label} is not a file at ${relativePath(filePath)}`);
	}

	if (executable) {
		try {
			accessSync(filePath, constants.X_OK);
		} catch {
			fail(`${label} is not executable at ${relativePath(filePath)}`);
		}
	}

	console.log(`[packaged-smoke] ${label}: ${relativePath(filePath)}`);
}

function findDirectoriesByName(rootDir, directoryName, maxDepth = 8) {
	if (!existsSync(rootDir)) {
		return [];
	}

	const matches = [];
	const queue = [{ dir: rootDir, depth: 0 }];

	while (queue.length > 0) {
		const current = queue.shift();
		if (!current || current.depth > maxDepth) {
			continue;
		}

		for (const entry of readdirSync(current.dir, { withFileTypes: true })) {
			if (!entry.isDirectory()) {
				continue;
			}

			const childDir = path.join(current.dir, entry.name);
			if (entry.name === directoryName) {
				matches.push(childDir);
				continue;
			}

			queue.push({ dir: childDir, depth: current.depth + 1 });
		}
	}

	return matches;
}

function findAppBundleDir(startDir) {
	let current = startDir;
	while (current !== path.dirname(current)) {
		if (current.endsWith(".app")) {
			return current;
		}
		current = path.dirname(current);
	}

	return null;
}

function findFirstExistingFile(candidates) {
	return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
}

function assertPackagedAppExecutable(unpackedRoot) {
	const appBundleDir = findAppBundleDir(path.dirname(unpackedRoot));
	if (!appBundleDir) {
		fail(`macOS app bundle not found for ${relativePath(unpackedRoot)}`);
	}

	const executablePath = findFirstExistingFile([
		path.join(appBundleDir, "Contents", "MacOS", productName),
		path.join(appBundleDir, "Contents", "MacOS", packageName),
	]);
	assertFile(
		executablePath ?? path.join(appBundleDir, "Contents", "MacOS", productName),
		"packaged app executable",
		{ executable: true },
	);
}

function getNativeArchTag(arch = process.arch) {
	return arch === "arm64" ? "darwin-arm64" : "darwin-x64";
}

function inferArchTagsFromUnpackedRoot(unpackedRoot) {
	const normalized = relativePath(unpackedRoot);
	if (normalized.includes("/mac-arm64/")) {
		return ["darwin-arm64"];
	}
	if (normalized.includes("/mac-universal/")) {
		return ["darwin-arm64", "darwin-x64"];
	}
	if (normalized.includes("/mac/")) {
		return ["darwin-x64"];
	}
	return [getNativeArchTag()];
}

function getRequiredArchTags(unpackedRoot) {
	const configured = process.env.PACKAGED_SMOKE_ARCH_TAGS?.trim();
	if (!configured) {
		return inferArchTagsFromUnpackedRoot(unpackedRoot);
	}

	return [
		...new Set(
			configured
				.split(",")
				.map((entry) => entry.trim())
				.filter(Boolean),
		),
	];
}

function getExpectedNativeHelperFiles(archTag) {
	if (archTag.startsWith("darwin-")) {
		return [
			{ name: "framelo-vision-analyzer", label: "Apple Vision analyzer", executable: true },
			{
				name: "framelo-screencapturekit-helper",
				label: "ScreenCaptureKit helper",
				executable: true,
			},
			{ name: "framelo-window-list", label: "Window list helper", executable: true },
			{
				name: "framelo-native-cursor-monitor",
				label: "Native cursor monitor helper",
				executable: true,
			},
			{ name: "whisper-cli", label: "Whisper CLI runtime", executable: true },
			{ name: "whisper-runtime.json", label: "Whisper runtime manifest" },
		];
	}

	return [];
}

function verifyFfmpeg(unpackedRoot) {
	const ffmpegPath = path.join(unpackedRoot, "node_modules", "ffmpeg-static", "ffmpeg");

	assertFile(ffmpegPath, "packaged FFmpeg binary", { executable: true });

	const output = execFileSync(ffmpegPath, ["-version"], {
		encoding: "utf8",
		timeout: 15000,
	});

	if (!output.startsWith("ffmpeg version")) {
		fail(`FFmpeg version smoke returned unexpected output from ${relativePath(ffmpegPath)}`);
	}

	console.log(output.split(/\r?\n/, 1)[0]);
}

function assertMacOSMinVersion(filePath, label) {
	if (process.platform !== "darwin") {
		return;
	}

	const output = execFileSync(MACOS_TOOLS.otool, ["-l", filePath], {
		encoding: "utf8",
		timeout: 15000,
	});
	const errors = collectMinMacOSVersionErrors(relativePath(filePath), output, MAX_MACOS_MINOS);
	if (errors.length > 0) {
		fail(`${label} deployment target check failed: ${errors.join("; ")}`);
	}

	const versions = parseOtoolMinMacOSVersions(output);
	console.log(`[packaged-smoke] ${label} minos: ${versions.join(", ")}`);
}

function verifyNativeHelpers(unpackedRoot) {
	const nativeBinRoot = path.join(unpackedRoot, "electron", "native", "bin");
	if (!existsSync(nativeBinRoot)) {
		fail(`native helper bin directory is missing at ${relativePath(nativeBinRoot)}`);
	}

	for (const archTag of getRequiredArchTags(unpackedRoot)) {
		const archDir = path.join(nativeBinRoot, archTag);
		if (!existsSync(archDir)) {
			fail(`native helper arch directory is missing at ${relativePath(archDir)}`);
		}

		const expectedFiles = getExpectedNativeHelperFiles(archTag);
		if (expectedFiles.length === 0) {
			fail(`no packaged helper expectations are defined for ${archTag}`);
		}

		for (const expectedFile of expectedFiles) {
			const filePath = path.join(archDir, expectedFile.name);
			const label = `${expectedFile.label} (${archTag})`;
			assertFile(filePath, label, {
				executable: expectedFile.executable,
			});
			if (expectedFile.executable && archTag.startsWith("darwin-")) {
				assertMacOSMinVersion(filePath, label);
			}
		}
	}
}

const unpackedRoots = findDirectoriesByName(releaseRoot, "app.asar.unpacked");

if (unpackedRoots.length === 0) {
	fail("no packaged app.asar.unpacked directory found under release/");
}

console.log(
	`[packaged-smoke] verifying ${unpackedRoots.length} packaged app root(s) for ${process.platform}/${process.arch}`,
);

for (const unpackedRoot of unpackedRoots) {
	console.log(`[packaged-smoke] root: ${relativePath(unpackedRoot)}`);
	assertPackagedAppExecutable(unpackedRoot);
	verifyFfmpeg(unpackedRoot);
	verifyNativeHelpers(unpackedRoot);
}

console.log("[packaged-smoke] packaged binary path smoke passed");
