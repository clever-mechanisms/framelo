// Layering: lists imports that cross a forbidden layer boundary (quality.config.json gates.layering).
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { findFiles, REPO_ROOT } from "./files.mjs";

const K = ts.SyntaxKind;
/** `vi.mock("x")` and friends load or replace module "x", so they count as imports too. */
const VITEST_MODULE_CALLS = new Set(["mock", "doMock", "unmock", "importActual", "importMock"]);

function stringArgument(call) {
	const [first] = call.arguments;
	return first && ts.isStringLiteralLike(first) ? first : null;
}

function isModuleCall(call) {
	const callee = call.expression;
	if (callee.kind === K.ImportKeyword) return true;
	if (ts.isIdentifier(callee)) return callee.text === "require";
	return (
		ts.isPropertyAccessExpression(callee) &&
		ts.isIdentifier(callee.expression) &&
		callee.expression.text === "vi" &&
		VITEST_MODULE_CALLS.has(callee.name.text)
	);
}

/** The module specifier literal a node refers to, if any. */
function specifierOf(node) {
	if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
		const specifier = node.moduleSpecifier;
		return specifier && ts.isStringLiteralLike(specifier) ? specifier : null;
	}
	if (ts.isImportTypeNode(node)) {
		const literal = ts.isLiteralTypeNode(node.argument) ? node.argument.literal : null;
		return literal && ts.isStringLiteralLike(literal) ? literal : null;
	}
	if (ts.isCallExpression(node) && isModuleCall(node)) return stringArgument(node);
	return null;
}

/** Every module specifier in `code` with its 1-based line: imports, re-exports, import(), require(), vi.mock(). */
function listImports(code, file) {
	const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
	const found = [];
	const visit = (node) => {
		const literal = specifierOf(node);
		if (literal) {
			const { line } = source.getLineAndCharacterOfPosition(literal.getStart(source));
			found.push({ specifier: literal.text, line: line + 1 });
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return found;
}

/** Repo-relative path a specifier points at (no extension resolution), or null for packages. */
function resolveSpecifier(specifier, file, aliases) {
	const alias = Object.keys(aliases).find((prefix) => specifier.startsWith(prefix));
	if (alias) return path.posix.normalize(aliases[alias] + specifier.slice(alias.length));
	if (!specifier.startsWith(".")) return null;
	return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
}

function isInside(target, directory) {
	return target === directory || target.startsWith(`${directory}/`);
}

const RESOLVE_SUFFIXES = ["", ".ts", ".tsx", ".mts", ".mjs", "/index.ts", "/index.tsx"];

/** Resolves an extensionless repo-relative target to a known source file, or null. */
function resolveSourceFile(target, fileSet) {
	for (const suffix of RESOLVE_SUFFIXES) {
		const candidate = `${target}${suffix}`;
		if (fileSet.has(candidate)) return candidate;
	}
	return null;
}

/** Builds a file-level import graph `{ adjacency, firstEdgeLine }` over `sources`. */
function buildImportGraph(sources, aliases) {
	const fileSet = new Set(sources.map((entry) => entry.file));
	const adjacency = new Map();
	const firstEdgeLine = new Map();
	for (const { file, code } of sources) {
		const targets = new Set();
		adjacency.set(file, targets);
		for (const { specifier, line } of listImports(code, file)) {
			const raw = resolveSpecifier(specifier, file, aliases);
			const resolved = raw ? resolveSourceFile(raw, fileSet) : null;
			if (!resolved || resolved === file) continue;
			targets.add(resolved);
			const edgeKey = `${file}->${resolved}`;
			if (!firstEdgeLine.has(edgeKey)) firstEdgeLine.set(edgeKey, line);
		}
	}
	return { adjacency, firstEdgeLine };
}

function popComponent(stack, onStack, root) {
	const component = [];
	while (stack.length > 0) {
		const node = stack.pop();
		onStack.delete(node);
		component.push(node);
		if (node === root) break;
	}
	return component;
}

/** Tarjan strongly connected components with more than one node (dependency cycles). */
function findStrongComponents(nodes, adjacency) {
	let nextIndex = 0;
	const index = new Map();
	const lowLink = new Map();
	const onStack = new Set();
	const stack = [];
	const cycles = [];

	const visit = (node) => {
		index.set(node, nextIndex);
		lowLink.set(node, nextIndex);
		nextIndex += 1;
		stack.push(node);
		onStack.add(node);

		for (const target of adjacency.get(node) ?? []) {
			if (!index.has(target)) {
				visit(target);
				lowLink.set(node, Math.min(lowLink.get(node), lowLink.get(target)));
			} else if (onStack.has(target)) {
				lowLink.set(node, Math.min(lowLink.get(node), index.get(target)));
			}
		}

		if (lowLink.get(node) === index.get(node)) {
			const component = popComponent(stack, onStack, node);
			if (component.length > 1) cycles.push(component.sort());
		}
	};

	for (const node of nodes) {
		if (!index.has(node)) visit(node);
	}
	return cycles;
}

function moduleOf(file, scopePrefix) {
	return file
		.slice(scopePrefix.length)
		.split("/")[0]
		.replace(/\.(ts|tsx|mts|mjs)$/, "");
}

function buildScopeGraph(files, adjacency, scope) {
	const prefix = `${scope}/`;
	const scopeFiles = files.filter((file) => file.startsWith(prefix));
	const modAdjacency = new Map();
	for (const file of scopeFiles) {
		const fromMod = moduleOf(file, prefix);
		if (!modAdjacency.has(fromMod)) modAdjacency.set(fromMod, new Set());
		for (const target of adjacency.get(file) ?? []) {
			if (!target.startsWith(prefix)) continue;
			const toMod = moduleOf(target, prefix);
			if (fromMod !== toMod) modAdjacency.get(fromMod).add(toMod);
		}
	}
	return modAdjacency;
}

function cycleLineFor(component, firstEdgeLine) {
	for (const from of component) {
		for (const to of component) {
			if (from === to) continue;
			const line = firstEdgeLine.get(`${from}->${to}`);
			if (line !== undefined) return { file: from, line };
		}
	}
	return { file: component[0], line: 1 };
}

/** Finds file-level and configured scope-level dependency cycles via Tarjan SCC. */
export function findDependencyCycles(sources, aliases = {}, scopes = []) {
	const files = sources.map((entry) => entry.file);
	const { adjacency, firstEdgeLine } = buildImportGraph(sources, aliases);
	const violations = [];

	for (const component of findStrongComponents(files, adjacency)) {
		const { file, line } = cycleLineFor(component, firstEdgeLine);
		violations.push({
			file,
			line,
			name: `cycle: ${component.join(" <-> ")}`,
			value: component.length,
		});
	}

	for (const scope of scopes) {
		const modAdjacency = buildScopeGraph(files, adjacency, scope);
		for (const component of findStrongComponents([...modAdjacency.keys()], modAdjacency)) {
			violations.push({
				file: scope,
				line: 1,
				name: `scope cycle (${scope}): {${component.join(", ")}}`,
				value: component.length,
			});
		}
	}
	return violations;
}

/** Violations of one rule: files matching `from` that import anything under a `forbid` directory. */
export function findLayeringViolations(sources, rule, aliases) {
	const violations = [];
	for (const { file, code } of sources) {
		for (const { specifier, line } of listImports(code, file)) {
			const target = resolveSpecifier(specifier, file, aliases);
			if (!target || !rule.forbid.some((directory) => isInside(target, directory))) continue;
			violations.push({ file, line, name: `import "${specifier}"`, value: 1 });
		}
	}
	return violations;
}

/** Reads the files of every rule in `config` (gates.layering) and returns all violations. */
export function checkLayering(config, root = REPO_ROOT) {
	const aliases = config.aliases ?? {};
	const ruleViolations = config.rules.flatMap((rule) => {
		const files = findFiles({ include: rule.from, exclude: rule.exclude ?? [] }, root);
		const sources = files.map((file) => ({
			file,
			code: fs.readFileSync(path.join(root, file), "utf8"),
		}));
		return findLayeringViolations(sources, rule, aliases);
	});
	if (!config.cycles) return ruleViolations;
	const cycleFiles = findFiles(
		{ include: config.cycles.include, exclude: config.cycles.exclude ?? [] },
		root,
	);
	const cycleSources = cycleFiles.map((file) => ({
		file,
		code: fs.readFileSync(path.join(root, file), "utf8"),
	}));
	return [
		...ruleViolations,
		...findDependencyCycles(cycleSources, aliases, config.cycles.scopes ?? []),
	];
}
