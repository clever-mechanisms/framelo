import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveNamedProjectSavePath } from "./projectSavePath";

describe("resolveNamedProjectSavePath", () => {
	let dir: string;
	beforeEach(async () => {
		dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "framelo-save-path-")));
	});
	afterEach(async () => {
		await fs.rm(dir, { recursive: true, force: true });
	});

	it("saves a new project as .frame", async () => {
		await expect(resolveNamedProjectSavePath(dir, "Demo", null, "copy")).resolves.toBe(
			path.join(dir, "Demo.frame"),
		);
		await expect(resolveNamedProjectSavePath(dir, "Demo", null, "rename")).resolves.toBe(
			path.join(dir, "Demo.frame"),
		);
	});

	it("keeps saving a legacy .framelo project to its own file under the same name", async () => {
		const legacy = path.join(dir, "Demo.framelo");
		await fs.writeFile(legacy, "{}");
		for (const mode of ["copy", "rename"] as const) {
			await expect(resolveNamedProjectSavePath(dir, "Demo", legacy, mode)).resolves.toBe(
				legacy,
			);
		}
	});

	it("keeps a renamed legacy project's extension and gives copies the new one", async () => {
		const legacy = path.join(dir, "Demo.framelo");
		await fs.writeFile(legacy, "{}");
		await expect(resolveNamedProjectSavePath(dir, "Renamed", legacy, "rename")).resolves.toBe(
			path.join(dir, "Renamed.framelo"),
		);
		await expect(resolveNamedProjectSavePath(dir, "Copy", legacy, "copy")).resolves.toBe(
			path.join(dir, "Copy.frame"),
		);
	});

	it("renames a project opened from another folder in that folder and copies it to the library", async () => {
		const projectsDir = path.join(dir, "Projects");
		const teamDir = path.join(dir, "Dropbox", "Team");
		await fs.mkdir(projectsDir, { recursive: true });
		await fs.mkdir(teamDir, { recursive: true });
		const outside = path.join(teamDir, "demo.frame");
		const legacyOutside = path.join(teamDir, "old.framelo");
		await fs.writeFile(outside, "{}");
		await fs.writeFile(legacyOutside, "{}");
		await fs.writeFile(path.join(projectsDir, "Taken.frame"), "{}");

		await expect(
			resolveNamedProjectSavePath(projectsDir, "Renamed", outside, "rename"),
		).resolves.toBe(path.join(teamDir, "Renamed.frame"));
		await expect(
			resolveNamedProjectSavePath(projectsDir, "Renamed", legacyOutside, "rename"),
		).resolves.toBe(path.join(teamDir, "Renamed.framelo"));
		// A name only taken in the library is free in the project's own folder.
		await expect(
			resolveNamedProjectSavePath(projectsDir, "Taken", outside, "rename"),
		).resolves.toBe(path.join(teamDir, "Taken.frame"));
		// A name taken next to it is returned so the overwrite check refuses it.
		await expect(
			resolveNamedProjectSavePath(projectsDir, "old", outside, "rename"),
		).resolves.toBe(legacyOutside);
		await expect(
			resolveNamedProjectSavePath(projectsDir, "Copy", outside, "copy"),
		).resolves.toBe(path.join(projectsDir, "Copy.frame"));
	});

	it("points at another project that already has the name so the overwrite check sees it", async () => {
		const other = path.join(dir, "Taken.framelo");
		await fs.writeFile(other, "{}");
		const active = path.join(dir, "Active.frame");
		await fs.writeFile(active, "{}");
		await expect(resolveNamedProjectSavePath(dir, "Taken", active, "rename")).resolves.toBe(
			other,
		);
		await expect(resolveNamedProjectSavePath(dir, "Taken", null, "copy")).resolves.toBe(other);
	});

	it("does not treat a folder or a non-project active file as the target", async () => {
		await fs.mkdir(path.join(dir, "Folder.framelo"));
		await expect(resolveNamedProjectSavePath(dir, "Folder", null, "copy")).resolves.toBe(
			path.join(dir, "Folder.frame"),
		);
		const json = path.join(dir, "Demo.json");
		await fs.writeFile(json, "{}");
		await expect(resolveNamedProjectSavePath(dir, "Demo", json, "rename")).resolves.toBe(
			path.join(dir, "Demo.frame"),
		);
	});
});
