import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { createUntitledProject, getUntitledProjectBaseName } from "./createUntitledProject";

const dirs: string[] = [];
afterEach(async () => {
	await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});
it("publishes complete, uniquely named .frame projects under concurrent creation without replacing existing projects", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-new-"));
	dirs.push(dir);
	await fs.writeFile(path.join(dir, "Untitled Project.framelo"), "original");
	const paths = await Promise.all(
		[1, 2, 3].map((n) => createUntitledProject(dir, JSON.stringify({ id: n }))),
	);
	// A legacy project keeps its name: the new ones are numbered rather than shown twice.
	expect(paths.map((p) => path.basename(p)).sort()).toEqual([
		"Untitled Project 1.frame",
		"Untitled Project 2.frame",
		"Untitled Project 3.frame",
	]);
	expect(await fs.readFile(path.join(dir, "Untitled Project.framelo"), "utf8")).toBe("original");
	for (let i = 0; i < paths.length; i++)
		expect(JSON.parse(await fs.readFile(paths[i], "utf8"))).toEqual({ id: i + 1 });
	expect((await fs.readdir(dir)).filter((p) => p.endsWith(".tmp"))).toEqual([]);
});

it("names new projects in the app language and keeps the name safe for the file system", async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "framelo-new-"));
	dirs.push(dir);
	const first = await createUntitledProject(
		dir,
		"{}",
		getUntitledProjectBaseName("Unbenanntes Projekt"),
	);
	const second = await createUntitledProject(
		dir,
		"{}",
		getUntitledProjectBaseName("Unbenanntes Projekt"),
	);
	expect([path.basename(first), path.basename(second)]).toEqual([
		"Unbenanntes Projekt.frame",
		"Unbenanntes Projekt 1.frame",
	]);
	expect(getUntitledProjectBaseName("未命名项目")).toBe("未命名项目");
	expect(getUntitledProjectBaseName("../a/b:c*?\u0000 ")).toBe("abc");
	expect(getUntitledProjectBaseName("  ...  ")).toBe("Untitled Project");
	expect(getUntitledProjectBaseName("Demo. . .")).toBe("Demo");
	expect(getUntitledProjectBaseName("v1.2 final")).toBe("v1.2 final");
	expect(getUntitledProjectBaseName(42)).toBe("Untitled Project");
	expect(getUntitledProjectBaseName(undefined)).toBe("Untitled Project");
});
