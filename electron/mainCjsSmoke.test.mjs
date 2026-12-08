import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SMOKE_SCRIPT = fileURLToPath(
	new URL("../scripts/smoke-electron-main-cjs.mjs", import.meta.url),
);

describe("Electron main CJS smoke", () => {
	let dir = "";
	let bundles = 0;

	beforeAll(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-main-cjs-"));
	});

	afterAll(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	async function smoke(source) {
		const bundle = path.join(dir, `main-${++bundles}.cjs`);
		await fs.writeFile(bundle, source);
		return spawnSync(process.execPath, [SMOKE_SCRIPT, bundle], { encoding: "utf8" });
	}

	it("passes a CommonJS bundle", async () => {
		const result = await smoke('"use strict";const e=require("electron");exports.MAIN_DIST=e;');
		expect(result.status).toBe(0);
	});

	// What Vite wrote when an ESM output of the main build landed on main.cjs.
	it.each([
		['import{app as e}from"electron";e.whenReady();'],
		["const e=1;export{e as MAIN_DIST};"],
		["const u=import.meta.url;module.exports=u;"],
	])("fails a bundle with ESM syntax: %s", async (source) => {
		const result = await smoke(source);
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("does not parse as CommonJS");
	});
});
