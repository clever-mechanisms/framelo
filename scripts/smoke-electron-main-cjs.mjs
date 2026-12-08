// Checks that the built Electron main bundle is plain CommonJS. Electron loads main.cjs as
// CommonJS, so any ESM syntax left in it (`import`, `export`, `import.meta`) fails the launch.
// Usage: node scripts/smoke-electron-main-cjs.mjs [path/to/main.cjs] (default dist-electron/main.cjs)
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mainBundlePath = process.argv[2]
	? path.resolve(process.argv[2])
	: fileURLToPath(new URL("../dist-electron/main.cjs", import.meta.url));

// `--check` parses a .cjs file as CommonJS without running it; ESM syntax is a SyntaxError.
const checkResult = spawnSync(process.execPath, ["--check", mainBundlePath], {
	encoding: "utf8",
});

if (checkResult.status !== 0) {
	const details = [checkResult.stdout, checkResult.stderr].filter(Boolean).join("\n");
	const suffix = details ? `\n${details}` : "";
	console.error(`${mainBundlePath} does not parse as CommonJS:${suffix}`);
	process.exit(1);
}

console.log(`Electron main CJS smoke passed: ${mainBundlePath}`);
