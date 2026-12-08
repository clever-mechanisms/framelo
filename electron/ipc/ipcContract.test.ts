import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The types keep channel names and payloads in step; these checks keep every channel
// going through the typed helpers, and every contract channel served by main.
const repoRoot = path.resolve(__dirname, "../..");
const contractSource = fs.readFileSync(path.join(repoRoot, "shared/ipc/contract.ts"), "utf8");
const contractDir = path.join(repoRoot, "shared/ipc/contract");
const domainSources = fs
	.readdirSync(contractDir)
	.filter((name) => name.endsWith(".ts"))
	.map((name) => fs.readFileSync(path.join(contractDir, name), "utf8"));

/** The domain interfaces a merged contract interface extends. */
function mergedInterfaces(interfaceName: string): string[] {
	const match = new RegExp(`interface ${interfaceName}\\s+extends([^{]+)\\{\\}`).exec(
		contractSource,
	);
	expect(match).not.toBeNull();
	return (match?.[1] ?? "").split(",").map((name) => name.trim());
}

function interfaceChannels(interfaceName: string): string[] {
	const sources = domainSources.filter((source) =>
		source.includes(`export interface ${interfaceName} {`),
	);
	expect(sources, interfaceName).toHaveLength(1);
	const source = sources[0];
	const start = source.indexOf(`export interface ${interfaceName} {`);
	const body = source.slice(start, source.indexOf("\n}\n", start));
	return [...body.matchAll(/^\t"([^"]+)":/gm)].map((match) => match[1]);
}

function contractChannels(interfaceName: string): string[] {
	return mergedInterfaces(interfaceName).flatMap(interfaceChannels).sort();
}

function mainProcessSources(): Array<{ file: string; source: string }> {
	const files: string[] = [];
	const walk = (dir: string) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const fullPath = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				if (entry.name !== "native") walk(fullPath);
			} else if (/\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name)) {
				files.push(fullPath);
			}
		}
	};
	walk(path.join(repoRoot, "electron"));
	return files.map((file) => ({
		file: path.relative(repoRoot, file),
		source: fs.readFileSync(file, "utf8"),
	}));
}

function registeredChannels(pattern: RegExp): string[] {
	return mainProcessSources()
		.flatMap(({ source }) => [...source.matchAll(pattern)].map((match) => match[1]))
		.sort();
}

describe("IPC contract", () => {
	it("has exactly one main handler per invoke channel", () => {
		expect(registeredChannels(/\bipc\.handle\(\s*"([^"]+)"/g)).toEqual(
			contractChannels("IpcInvokeContract"),
		);
	});

	it("has a main listener for every renderer message", () => {
		const listened = new Set(registeredChannels(/\bipc\.(?:on|once|onSync)\(\s*"([^"]+)"/g));
		expect([...listened].sort()).toEqual(
			[...contractChannels("IpcSendContract"), ...contractChannels("IpcSyncContract")].sort(),
		);
	});

	it("registers and sends IPC only through the typed helpers", () => {
		const offenders = mainProcessSources()
			.filter(({ file }) => file !== path.join("electron", "ipcCore", "typedIpc.ts"))
			.flatMap(({ file, source }) =>
				[
					...source.matchAll(
						/\bipcMain\.(?:handle|handleOnce|on|once)\(|\.ipc\.(?:handle|on|once)\(|\b(?:webContents|sender)\.send\(/g,
					),
				].map((match) => `${file}: ${match[0]}`),
			)
			.filter((entry) => !entry.startsWith(path.join("electron", "preload.ts")));
		expect(offenders).toEqual([]);
	});

	it("only calls ipcRenderer from the preload's typed helpers", () => {
		const preload = fs.readFileSync(path.join(repoRoot, "electron/preload.ts"), "utf8");
		expect(preload.match(/ipcRenderer\.(?:invoke|send|sendSync|on)\(\s*"/g)).toBeNull();
	});
});
