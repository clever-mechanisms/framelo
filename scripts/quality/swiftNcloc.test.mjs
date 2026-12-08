import { describe, expect, it } from "vitest";
import { swiftNcloc } from "./swiftNcloc.mjs";

const lines = (...source) => source.join("\n");

describe("swiftNcloc", () => {
	it("counts lines holding code, not blank or comment lines", () => {
		const code = lines(
			"import Foundation",
			"",
			"// A line comment",
			"/// A doc comment",
			"let a = 1 // trailing",
			"\t",
			"/* block",
			"   comment */",
			"func f() {}",
		);
		expect(swiftNcloc(code)).toBe(3);
	});

	it("nests block comments, as Swift does", () => {
		const code = lines("/* outer", "/* inner */", "still a comment", "*/", "let b = 2");
		expect(swiftNcloc(code)).toBe(1);
	});

	it("counts code before and after a block comment on its lines", () => {
		expect(swiftNcloc(lines("let a = 1 /* x", "y */ let b = 2", "/* z */"))).toBe(2);
	});

	it("does not start comments inside string literals", () => {
		const code = lines(
			'let url = "http://example.com/*"',
			"let c = 3",
			'let raw = #"a "quoted" // part"#',
			'let escaped = "a \\" // still a string"',
			'let hashes = ##"say "#hi"# /* here"##',
		);
		expect(swiftNcloc(code)).toBe(5);
	});

	it("counts the lines of a multi-line string but not its blank lines", () => {
		const code = lines(
			'let text = """',
			"\tfirst // not a comment",
			"",
			"\tlast \\",
			'\t"""',
			"// after",
		);
		expect(swiftNcloc(code)).toBe(4);
	});

	it("handles interpolation holding a string", () => {
		const code = lines('print("\\(name ?? "none") // x")', "// comment", "let d = 4");
		expect(swiftNcloc(code)).toBe(2);
	});
});
