import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("renderer entry", () => {
	it("does not use top-level await", () => {
		// The window chunks import shared code from the entry chunk, so a top-level await on
		// their dynamic import deadlocks module evaluation in the built bundle (the app never
		// renders). Unit tests and the Vite dev server don't bundle, so they can't catch it.
		const source = readFileSync(path.join(__dirname, "main.tsx"), "utf8");
		expect(source).not.toMatch(/^await\s/m);
		expect(source).not.toMatch(/^(?:const|let|var)\s[^=]+=\s*await\s/m);
	});
});
