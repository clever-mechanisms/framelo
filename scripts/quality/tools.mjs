// Runs the external tools (vitest coverage, knip, jscpd) and reads their output.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";

const require = createRequire(import.meta.url);

function binPath(root, name) {
	return path.join(root, "node_modules", ".bin", name);
}

/** Runs a command with stdout/stderr going to files (so a busy event loop never blocks it). */
function runToFiles(command, args, { cwd, stdoutPath, stderrPath = stdoutPath }) {
	const stdout = fs.openSync(stdoutPath, "w");
	const stderr = stderrPath === stdoutPath ? stdout : fs.openSync(stderrPath, "w");
	return new Promise((resolve) => {
		const child = spawn(command, args, { cwd, stdio: ["ignore", stdout, stderr] });
		const finish = (exitCode, error) => {
			fs.closeSync(stdout);
			if (stderr !== stdout) fs.closeSync(stderr);
			resolve({ exitCode, error });
		};
		child.on("error", (error) => finish(null, error.message));
		child.on("close", (code) => finish(code));
	});
}

function readTail(file, max = 600) {
	try {
		return fs.readFileSync(file, "utf8").trim().slice(-max);
	} catch {
		return "";
	}
}

/** `vitest run --coverage`, writing lcov even when tests fail. */
export async function runCoverage(root, logPath) {
	const started = Date.now();
	const result = await runToFiles(
		binPath(root, "vitest"),
		["run", "--coverage", "--coverage.reportOnFailure"],
		{ cwd: root, stdoutPath: logPath },
	);
	const log = stripVTControlCharacters(fs.readFileSync(logPath, "utf8"));
	const tests = /Tests\s+([^\n]+)/.exec(log)?.[1]?.trim() ?? null;
	return {
		exitCode: result.exitCode,
		error: result.error,
		tests,
		log: logPath,
		ms: Date.now() - started,
	};
}

export async function runKnip(root) {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "framelo-knip-"));
	const stdoutPath = path.join(directory, "knip.json");
	const stderrPath = path.join(directory, "knip.err");
	try {
		// --no-gitignore: agent worktrees live under the main checkout's ignored `.claude/`,
		// which makes knip drop absolute entry paths. knip.json's `project` globs are explicit.
		const result = await runToFiles(
			binPath(root, "knip"),
			["--reporter", "json", "--no-progress", "--no-gitignore"],
			{ cwd: root, stdoutPath, stderrPath },
		);
		try {
			return { report: JSON.parse(fs.readFileSync(stdoutPath, "utf8")) };
		} catch {
			return {
				error: `knip failed (exit ${result.exitCode}): ${result.error ?? readTail(stderrPath)}`,
			};
		}
	} finally {
		fs.rmSync(directory, { recursive: true, force: true });
	}
}

function toRelative(root, file) {
	const absolute = path.isAbsolute(file) ? file : path.join(root, file);
	return path.relative(root, absolute).split(path.sep).join("/");
}

function cloneSide(root, side) {
	return { file: toRelative(root, side.name), start: side.start, end: side.end };
}

export async function runJscpd(root) {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), "framelo-jscpd-"));
	const logPath = path.join(directory, "jscpd.log");
	try {
		// Resolved as a module (not via .bin) so knip sees jscpd is used.
		const jscpd = require.resolve("jscpd/run-jscpd.js");
		const result = await runToFiles(
			process.execPath,
			[
				jscpd,
				"--config",
				".jscpd.json",
				"--reporters",
				"json",
				"--output",
				directory,
				"--absolute",
				"--silent",
				"--no-tips",
			],
			{ cwd: root, stdoutPath: logPath },
		);
		const reportPath = path.join(directory, "jscpd-report.json");
		if (!fs.existsSync(reportPath)) {
			return {
				error: `jscpd failed (exit ${result.exitCode}): ${result.error ?? readTail(logPath)}`,
			};
		}
		const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));
		const clones = report.duplicates.map((clone) => ({
			lines: clone.lines,
			tokens: clone.tokens,
			first: cloneSide(root, clone.firstFile),
			second: cloneSide(root, clone.secondFile),
		}));
		return { report: { statistics: report.statistics.total, clones } };
	} finally {
		fs.rmSync(directory, { recursive: true, force: true });
	}
}
