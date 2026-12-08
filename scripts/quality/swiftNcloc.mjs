// NCLOC for Swift sources: the lines holding something other than whitespace and comments.
// `//` comments run to the end of the line; `/* */` comments nest, as in Swift. String
// literals (plain, multi-line `"""` and raw `#"…"#`) are code, so comment markers inside
// them don't start a comment. Interpolated expressions are scanned as part of their string,
// which keeps the count right unless a nested string literal in one contains `/*`.

const WHITESPACE = /\s/;

function countHashes(text, index) {
	let end = index;
	while (text[end] === "#") end += 1;
	return end - index;
}

/** The string literal opening at `index` in code, or null: `{ length, hashes, multiline }`. */
function stringOpening(text, index) {
	const hashes = countHashes(text, index);
	if (text[index + hashes] !== '"') return null;
	const multiline = text.startsWith('"""', index + hashes);
	return { length: hashes + (multiline ? 3 : 1), hashes, multiline };
}

function stringCloser(literal) {
	return (literal.multiline ? '"""' : '"') + "#".repeat(literal.hashes);
}

function scanBlockComment(text, index, state) {
	if (text.startsWith("/*", index)) {
		state.commentDepth += 1;
		return index + 2;
	}
	if (text.startsWith("*/", index)) {
		state.commentDepth -= 1;
		return index + 2;
	}
	return index + 1;
}

function scanString(text, index, state) {
	if (!WHITESPACE.test(text[index])) state.codeLines.add(state.line);
	const closer = stringCloser(state.literal);
	if (text.startsWith(closer, index)) {
		state.literal = null;
		return index + closer.length;
	}
	// A backslash escapes the next character in a plain string (a line break is left for the
	// caller to count); in a raw one it is literal.
	const escapes = text[index] === "\\" && state.literal.hashes === 0 && text[index + 1] !== "\n";
	return escapes ? index + 2 : index + 1;
}

function scanCode(text, index, state) {
	if (text.startsWith("//", index)) {
		const end = text.indexOf("\n", index);
		return end === -1 ? text.length : end;
	}
	if (text.startsWith("/*", index)) {
		state.commentDepth = 1;
		return index + 2;
	}
	if (WHITESPACE.test(text[index])) return index + 1;
	state.codeLines.add(state.line);
	const literal = stringOpening(text, index);
	if (literal) {
		state.literal = literal;
		return index + literal.length;
	}
	return index + 1;
}

function scanAt(text, index, state) {
	if (state.commentDepth > 0) return scanBlockComment(text, index, state);
	if (state.literal) return scanString(text, index, state);
	return scanCode(text, index, state);
}

/** The number of lines in a Swift source that hold code. */
export function swiftNcloc(text) {
	const state = { line: 1, commentDepth: 0, literal: null, codeLines: new Set() };
	let index = 0;
	while (index < text.length) {
		if (text[index] === "\n") {
			state.line += 1;
			index += 1;
		} else {
			index = scanAt(text, index, state);
		}
	}
	return state.codeLines.size;
}
