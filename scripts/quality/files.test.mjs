import { describe, expect, it } from "vitest";
import { createMatcher, globToRegExp } from "./files.mjs";

describe("globToRegExp", () => {
	it("supports **, *, ? and braces", () => {
		const sources = globToRegExp("src/**/*.{ts,tsx}");
		expect(sources.test("src/a.ts")).toBe(true);
		expect(sources.test("src/x/y/z.tsx")).toBe(true);
		expect(sources.test("src/a.js")).toBe(false);
		expect(sources.test("lib/src/a.ts")).toBe(false);
		expect(globToRegExp("file?.ts").test("file1.ts")).toBe(true);
	});

	it("matches the default excludes", () => {
		const excluded = createMatcher(["**/*.test.*", "dist*/**", "**/testing/**"]);
		expect(excluded("src/a.test.ts")).toBe(true);
		expect(excluded("electron/x.test.mjs")).toBe(true);
		expect(excluded("dist-electron/main.cjs")).toBe(true);
		expect(excluded("src/components/video-editor/testing/minimalDom.ts")).toBe(true);
		expect(excluded("src/components/latest.ts")).toBe(false);
	});
});
