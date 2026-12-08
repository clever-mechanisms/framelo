import { describe, expect, it } from "vitest";
import { analyzeSource, DEFAULT_METRIC_OPTIONS } from "./metrics.mjs";

function analyze(code, { file = "fixture.ts", options = DEFAULT_METRIC_OPTIONS } = {}) {
	return analyzeSource(code, file, options);
}

function only(code, name, settings) {
	const fn = analyze(code, settings).functions.find((candidate) => candidate.name === name);
	if (!fn) throw new Error(`no function named ${name}`);
	return fn;
}

const withCognitive = (cognitive) => ({ options: { ...DEFAULT_METRIC_OPTIONS, cognitive } });
const withCyclomatic = (cyclomatic) => ({ options: { ...DEFAULT_METRIC_OPTIONS, cyclomatic } });

const BRANCHY = `
function f(a, b = 1) {
	if (a && b && c || d) {
		for (const x of a) {
			if (x) continue;
		}
	} else if (b) {
	} else {
	}
	return a ? b : c;
}`;

describe("cyclomatic complexity (ESLint `complexity`, classic)", () => {
	it("is 1 for straight-line code", () => {
		expect(only("function a() { return 1; }", "a").cyclomatic).toBe(1);
	});

	it("counts branches, loops, logical operators and default values", () => {
		// 1 + default b + if + && + && + || + for-of + if + else-if + ?: = 10
		expect(only(BRANCHY, "f").cyclomatic).toBe(10);
	});

	it("counts each non-default case", () => {
		const code =
			"function s(a) { switch (a) { case 1: case 2: break; case 3: return; default: } }";
		expect(only(code, "s").cyclomatic).toBe(4);
	});

	it("counts every loop kind and catch", () => {
		const code =
			"function l(o, x, y) { for (;;) {} while (x) {} do {} while (y); for (const k in o) {} try {} catch {} }";
		expect(only(code, "l").cyclomatic).toBe(6);
	});

	it("counts optional chaining, logical assignment and destructuring defaults", () => {
		const code = "function f({ a = 1 }, b = 2) { x ??= y; return o?.p?.q(); }";
		// 1 + a=1 + b=2 + ??= + ?. + ?. = 6
		expect(only(code, "f").cyclomatic).toBe(6);
		const plain = withCyclomatic({ countOptionalChaining: false, countDefaultValues: false });
		expect(only(code, "f", plain).cyclomatic).toBe(2);
	});

	it("leaves nested functions to themselves", () => {
		const code = "function outer(a) { if (a) {} const inner = () => (a ? 1 : 2); }";
		expect(only(code, "outer").cyclomatic).toBe(2);
		expect(only(code, "outer › inner").cyclomatic).toBe(2);
	});
});

describe("cognitive complexity (SonarJS S3776)", () => {
	const noRecursion = withCognitive({ countRecursion: false, countOrAndNullishSequences: false });

	it("adds nesting to structural increments and +1 for else/else-if", () => {
		// if +1, && run +1, for +2, if +3, else-if +1, else +1, ?: +1 = 10
		expect(only(BRANCHY, "f", noRecursion).cognitive).toBe(10);
	});

	it("nests loops, ifs and conditionals", () => {
		const code = `
function g(xs) {
	for (const x of xs) {
		if (x) {
			while (x.next) {
				x = x.next ? x.next : null;
			}
		}
	}
}`;
		// for +1, if +2, while +3, ?: +4
		expect(only(code, "g").cognitive).toBe(10);
	});

	it("counts a switch once and nests its cases", () => {
		const code =
			"function s(a, b) { switch (a) { case 1: if (b) {} break; default: return; } }";
		expect(only(code, "s").cognitive).toBe(3);
	});

	it("nests catch blocks but not try blocks", () => {
		const code = "function t(a, b) { try { if (a) {} } catch (e) { if (b) {} } }";
		// if +1, catch +1, if +2
		expect(only(code, "t").cognitive).toBe(4);
	});

	it("counts runs of && once; || and ?? only when configured", () => {
		const code = "function l(a, b, c, d, e) { return a && b && c || d && e; }";
		expect(only(code, "l").cognitive).toBe(2);
		const whitepaper = withCognitive({
			countRecursion: false,
			countOrAndNullishSequences: true,
		});
		expect(only(code, "l", whitepaper).cognitive).toBe(3);
	});

	it("ignores same-operator short circuits rendered in JSX", () => {
		const settings = { file: "fixture.tsx" };
		expect(
			only("function C() { return <div>{a && b && <span />}</div>; }", "C", settings)
				.cognitive,
		).toBe(0);
		expect(
			only("function D() { return <div>{(a || b) && <span />}</div>; }", "D", settings)
				.cognitive,
		).toBe(1);
	});

	it("adds +1 for labelled jumps", () => {
		expect(only("function j() { outer: for (;;) { break outer; } }", "j").cognitive).toBe(2);
	});

	it("adds +1 per recursive call when countRecursion is on", () => {
		const code = "function fact(n) { return n <= 1 ? 1 : n * fact(n - 1); }";
		expect(only(code, "fact").cognitive).toBe(2);
		expect(only(code, "fact", noRecursion).cognitive).toBe(1);
	});

	it("measures nested functions on their own", () => {
		const code = "function o(items) { items.map((x) => { if (x) {} }); }";
		expect(only(code, "o").cognitive).toBe(0);
		expect(only(code, "o › items.map(…) callback").cognitive).toBe(1);
	});

	it("mirrors Sonar's extra nesting after a function used as a conditional branch", () => {
		const code = "function q(c) { const f = c ? () => 1 : 2; if (c) {} }";
		// ?: +1, then the if is counted one level deeper: +2
		expect(only(code, "q").cognitive).toBe(3);
	});
});

describe("Halstead difficulty", () => {
	it("is (n1 / 2) × (N2 / n2) over the body's tokens", () => {
		// operators { return + * (n1 = 4); operands a b a (n2 = 2, N2 = 3)
		const { halstead } = only("function h(a, b) { return a + b * a; }", "h");
		expect(halstead).toMatchObject({ n1: 4, n2: 2, N2: 3, difficulty: 3 });
	});

	it("skips TypeScript-only syntax", () => {
		const code = "function t(x: number): number { const y: number = x as number; return y!; }";
		// operators { const = return; operands y x y
		expect(only(code, "t").halstead).toMatchObject({ n1: 4, n2: 2, N2: 3, difficulty: 3 });
		const generic = only("function g() { return f<string>(1); }", "g").halstead;
		expect(generic).toMatchObject({ n1: 3, n2: 2, N2: 2, difficulty: 1.5 });
	});

	it("is 0 without operands and excludes nested function bodies", () => {
		expect(only("function e() {}", "e").halstead.difficulty).toBe(0);
		const outer = only("function o() { run(() => { a + b + c; }); }", "o").halstead;
		// operators { ( ; operands run
		expect(outer).toMatchObject({ n1: 2, n2: 1, N2: 1 });
	});
});

describe("NCLOC", () => {
	it("counts lines holding code, not blank or comment lines", () => {
		const code = [
			"// comment",
			"/* block",
			"   comment */",
			"const a = 1;",
			"",
			"/** doc */",
			"function f() {",
			"\treturn `x",
			"y`;",
			"}",
			"",
		].join("\n");
		expect(analyze(code).ncloc).toBe(5);
	});

	it("skips blank lines inside JSX text", () => {
		const code = [
			"const el = (",
			"\t<div>",
			"\t\thello",
			"",
			"\t\tworld",
			"\t</div>",
			");",
		].join("\n");
		expect(analyze(code, { file: "fixture.tsx" }).ncloc).toBe(6);
	});
});

describe("function names and ranges", () => {
	it("names methods, accessors, variables, callbacks and handlers", () => {
		const code = `
class Foo {
	bar() {}
	get x() { return 1; }
	constructor() {}
}
const arrow = () => 1;
useEffect(() => {});
const view = <button onClick={() => go()} />;
rows.filter(Boolean).map((row) => row);
`;
		const names = analyze(code, { file: "fixture.tsx" }).functions.map((fn) => fn.name);
		expect(names).toEqual([
			"Foo.bar",
			"get Foo.x",
			"Foo.constructor",
			"arrow",
			"useEffect(…) callback",
			"onClick handler",
			"….map(…) callback",
		]);
	});

	it("reports 1-based line ranges and nested ranges", () => {
		const code = "function outer() {\n\tconst inner = () => {\n\t\treturn 1;\n\t};\n}\n";
		const [outer] = analyze(code).functions;
		expect(outer).toMatchObject({ startLine: 1, endLine: 5, nestedRanges: [[2, 4]] });
	});
});
