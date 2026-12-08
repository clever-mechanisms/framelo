import { describe, expect, it } from "vitest";
import { findDependencyCycles, findLayeringViolations } from "./layering.mjs";

const RULE = { forbid: ["src/components"] };
const ALIASES = { "@/": "src/" };

function violations(file, code) {
	return findLayeringViolations([{ file, code }], RULE, ALIASES).map(
		({ line, name }) => `${line} ${name}`,
	);
}

describe("layering", () => {
	it("reports every way a lib file can reach into components", () => {
		const code = [
			'import { a } from "@/components/video-editor/a";',
			'import type { B } from "../../components/b";',
			'export { c } from "@/components/c";',
			'const d = await import("@/components/d");',
			'vi.mock("@/components/e", () => ({}));',
			'type F = typeof import("../../components/f");',
			'const g = require("@/components");',
		].join("\n");
		expect(violations("src/lib/scene/x.ts", code)).toEqual([
			'1 import "@/components/video-editor/a"',
			'2 import "../../components/b"',
			'3 import "@/components/c"',
			'4 import "@/components/d"',
			'5 import "@/components/e"',
			'6 import "../../components/f"',
			'7 import "@/components"',
		]);
	});

	it("allows lib, packages, look-alike names and imports in comments or strings", () => {
		const code = [
			'import { a } from "@/lib/scene/model/clips";',
			'import { b } from "../components/b";',
			'import { c } from "@/componentsKit/c";',
			'import { Graphics } from "pixi.js";',
			'// import { d } from "@/components/d";',
			'const e = "@/components/e";',
		].join("\n");
		expect(violations("src/lib/scene/x.ts", code)).toEqual([]);
	});

	it("catches shared -> src, hooks -> components, and ipcCore -> ipc violations", () => {
		expect(
			findLayeringViolations(
				[{ file: "shared/domain/a.ts", code: 'import { x } from "../../src/lib/x";' }],
				{ forbid: ["src", "electron"] },
				ALIASES,
			),
		).toEqual([
			{ file: "shared/domain/a.ts", line: 1, name: 'import "../../src/lib/x"', value: 1 },
		]);
		expect(
			findLayeringViolations(
				[
					{
						file: "src/hooks/useThing.ts",
						code: 'import { toast } from "@/components/ui/toast";',
					},
				],
				{ forbid: ["src/components"] },
				ALIASES,
			),
		).toEqual([
			{
				file: "src/hooks/useThing.ts",
				line: 1,
				name: 'import "@/components/ui/toast"',
				value: 1,
			},
		]);
		expect(
			findLayeringViolations(
				[
					{
						file: "electron/ipcCore/state.ts",
						code: 'import { h } from "../ipc/handlers";',
					},
				],
				{ forbid: ["electron/ipc"] },
				ALIASES,
			),
		).toEqual([
			{
				file: "electron/ipcCore/state.ts",
				line: 1,
				name: 'import "../ipc/handlers"',
				value: 1,
			},
		]);
	});

	it("catches src -> electron and electron -> src/{components,contexts,hooks} violations", () => {
		expect(
			findLayeringViolations(
				[
					{
						file: "src/lib/foo.ts",
						code: 'import { x } from "../../electron/ipcCore/state";',
					},
				],
				{ forbid: ["electron"] },
				ALIASES,
			),
		).toEqual([
			{
				file: "src/lib/foo.ts",
				line: 1,
				name: 'import "../../electron/ipcCore/state"',
				value: 1,
			},
		]);
		expect(
			findLayeringViolations(
				[
					{
						file: "electron/ipc/x.ts",
						code: [
							'import { A } from "../../src/components/A";',
							'import { B } from "../../src/contexts/B";',
							'import { C } from "../../src/hooks/C";',
							'import { ok } from "../../src/lib/ok";',
						].join("\n"),
					},
				],
				{ forbid: ["src/components", "src/contexts", "src/hooks"] },
				ALIASES,
			),
		).toHaveLength(3);
	});

	it("detects file-level and scope-level dependency cycles via Tarjan SCC", () => {
		const acyclic = [
			{ file: "src/lib/a/leaf.ts", code: "export const x = 1;" },
			{
				file: "src/lib/b/user.ts",
				code: 'import { x } from "@/lib/a/leaf"; export const y = x;',
			},
		];
		expect(findDependencyCycles(acyclic, ALIASES, ["src/lib"])).toEqual([]);

		const fileCycle = [
			{ file: "src/lib/a.ts", code: 'import type { B } from "./b"; export type A = B;' },
			{ file: "src/lib/b.ts", code: 'import type { A } from "./a"; export type B = A;' },
		];
		expect(findDependencyCycles(fileCycle, ALIASES, ["src/lib"])).toEqual([
			{
				file: "src/lib/a.ts",
				line: 1,
				name: "cycle: src/lib/a.ts <-> src/lib/b.ts",
				value: 2,
			},
			{
				file: "src/lib",
				line: 1,
				name: "scope cycle (src/lib): {a, b}",
				value: 2,
			},
		]);

		const scopeOnlyCycle = [
			{
				file: "src/lib/a/one.ts",
				code: 'import { two } from "../b/two"; export const one = two;',
			},
			{ file: "src/lib/b/two.ts", code: "export const two = 2;" },
			{
				file: "src/lib/b/three.ts",
				code: 'import { four } from "../a/four"; export const three = four;',
			},
			{ file: "src/lib/a/four.ts", code: "export const four = 4;" },
		];
		expect(findDependencyCycles(scopeOnlyCycle, ALIASES, ["src/lib"])).toEqual([
			{
				file: "src/lib",
				line: 1,
				name: "scope cycle (src/lib): {a, b}",
				value: 2,
			},
		]);
	});
});
