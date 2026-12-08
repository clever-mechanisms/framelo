// Per-function complexity metrics (cyclomatic, cognitive, Halstead) and per-file NCLOC,
// computed with the TypeScript compiler API. How each metric is counted is documented in
// scripts/quality/README.md; keep the two in sync.
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { REPO_ROOT } from "./files.mjs";
import { swiftNcloc } from "./swiftNcloc.mjs";

const K = ts.SyntaxKind;

export const DEFAULT_METRIC_OPTIONS = {
	cyclomatic: { countOptionalChaining: true, countDefaultValues: true },
	cognitive: { countRecursion: true, countOrAndNullishSequences: false },
};

const FUNCTION_KINDS = new Set([
	K.FunctionDeclaration,
	K.FunctionExpression,
	K.ArrowFunction,
	K.MethodDeclaration,
	K.GetAccessor,
	K.SetAccessor,
	K.Constructor,
]);

/** A function-like node with a body: one measured unit. */
function isFunctionUnit(node) {
	return FUNCTION_KINDS.has(node.kind) && node.body !== undefined;
}

const LOGICAL_OPERATORS = new Set([
	K.AmpersandAmpersandToken,
	K.BarBarToken,
	K.QuestionQuestionToken,
]);
const LOGICAL_ASSIGNMENTS = new Set([
	K.AmpersandAmpersandEqualsToken,
	K.BarBarEqualsToken,
	K.QuestionQuestionEqualsToken,
]);
const LOOP_KINDS = new Set([
	K.ForStatement,
	K.ForInStatement,
	K.ForOfStatement,
	K.WhileStatement,
	K.DoStatement,
]);
const CYCLOMATIC_BRANCH_KINDS = new Set([
	...LOOP_KINDS,
	K.IfStatement,
	K.ConditionalExpression,
	K.CatchClause,
	K.CaseClause,
]);

function isLogicalExpression(node) {
	return node.kind === K.BinaryExpression && LOGICAL_OPERATORS.has(node.operatorToken.kind);
}

function skipParentheses(node) {
	let current = node;
	while (current.kind === K.ParenthesizedExpression) current = current.expression;
	return current;
}

function forEachOwnChild(node, visit) {
	ts.forEachChild(node, (child) => {
		if (!isFunctionUnit(child)) visit(child);
	});
}

// --- Cyclomatic complexity (mirrors ESLint's `complexity` rule, classic variant) ---------

function cyclomaticIncrement(node, options) {
	if (CYCLOMATIC_BRANCH_KINDS.has(node.kind)) return 1;
	switch (node.kind) {
		case K.BinaryExpression:
			return LOGICAL_OPERATORS.has(node.operatorToken.kind) ||
				LOGICAL_ASSIGNMENTS.has(node.operatorToken.kind)
				? 1
				: 0;
		case K.PropertyAccessExpression:
		case K.ElementAccessExpression:
		case K.CallExpression:
			return options.countOptionalChaining && node.questionDotToken ? 1 : 0;
		case K.Parameter:
		case K.BindingElement:
			return options.countDefaultValues && node.initializer ? 1 : 0;
		case K.ShorthandPropertyAssignment:
			return options.countDefaultValues && node.objectAssignmentInitializer ? 1 : 0;
		default:
			return 0;
	}
}

/** 1 + decision points of the function's own code (parameters and body, nested functions excluded). */
function cyclomaticComplexity(fn, options = DEFAULT_METRIC_OPTIONS.cyclomatic) {
	let complexity = 1;
	const visit = (node) => {
		complexity += cyclomaticIncrement(node, options);
		forEachOwnChild(node, visit);
	};
	forEachOwnChild(fn, visit);
	return complexity;
}

// --- Cognitive complexity (mirrors SonarJS S3776, per function) --------------------------

function recursionTarget(fn) {
	if (fn.name && ts.isIdentifier(fn.name)) {
		const isMember = fn.kind === K.MethodDeclaration;
		return { name: fn.name.text, viaThis: isMember };
	}
	const parent = fn.parent;
	if (parent?.kind === K.VariableDeclaration && ts.isIdentifier(parent.name)) {
		return { name: parent.name.text, viaThis: false };
	}
	return null;
}

function isRecursiveCall(node, target) {
	if (!target || node.kind !== K.CallExpression) return false;
	const callee = skipParentheses(node.expression);
	if (!target.viaThis) return ts.isIdentifier(callee) && callee.text === target.name;
	return (
		ts.isPropertyAccessExpression(callee) &&
		callee.expression.kind === K.ThisKeyword &&
		callee.name.text === target.name
	);
}

function jsxShortCircuitChain(root, node) {
	const current = skipParentheses(node);
	if (current.kind === K.ConditionalExpression) return null;
	if (!isLogicalExpression(current)) return [];
	if (current.operatorToken.kind !== root.operatorToken.kind) return null;
	const left = jsxShortCircuitChain(root, current.left);
	const right = jsxShortCircuitChain(root, current.right);
	return left && right ? [...left, current, ...right] : null;
}

function parentSkippingParentheses(node) {
	let parent = node.parent;
	while (parent?.kind === K.ParenthesizedExpression) parent = parent.parent;
	return parent;
}

class CognitiveCounter {
	constructor(fn, options) {
		this.options = options;
		this.total = 0;
		this.leakedNesting = 0;
		this.handledLogical = new Set();
		this.recursion = options.countRecursion ? recursionTarget(fn) : null;
	}

	/** A structural increment: +1 plus the nesting level. */
	addStructural(nesting) {
		this.total += 1 + nesting + this.leakedNesting;
	}

	visitChildren(node, nesting) {
		forEachOwnChild(node, (child) => this.visit(child, nesting));
	}

	visit(node, nesting) {
		if (isFunctionUnit(node)) return;
		if (node.kind === K.IfStatement) return this.visitIf(node, nesting);
		if (LOOP_KINDS.has(node.kind))
			return this.visitNestingStructure(node, node.statement, nesting);
		if (node.kind === K.CatchClause)
			return this.visitNestingStructure(node, node.block, nesting);
		if (node.kind === K.SwitchStatement) return this.visitSwitch(node, nesting);
		if (node.kind === K.ConditionalExpression) return this.visitConditional(node, nesting);
		if ((node.kind === K.BreakStatement || node.kind === K.ContinueStatement) && node.label) {
			this.total += 1;
		} else if (isLogicalExpression(node)) {
			this.countLogical(node);
		} else if (isRecursiveCall(node, this.recursion)) {
			this.total += 1;
		}
		this.visitChildren(node, nesting);
	}

	visitIf(node, nesting) {
		const parent = node.parent;
		const isElseIf = parent.kind === K.IfStatement && parent.elseStatement === node;
		if (isElseIf) this.total += 1;
		else this.addStructural(nesting);
		this.visit(node.expression, nesting);
		this.visit(node.thenStatement, nesting + 1);
		const alternate = node.elseStatement;
		if (!alternate) return;
		if (alternate.kind === K.IfStatement) {
			this.visit(alternate, nesting);
		} else {
			this.total += 1;
			this.visit(alternate, nesting + 1);
		}
	}

	/** Loops and catch: structural +1 (+nesting); only `nested` (body/block) is nested deeper. */
	visitNestingStructure(node, nested, nesting) {
		this.addStructural(nesting);
		forEachOwnChild(node, (child) =>
			this.visit(child, child === nested ? nesting + 1 : nesting),
		);
	}

	visitSwitch(node, nesting) {
		this.addStructural(nesting);
		this.visit(node.expression, nesting);
		for (const clause of node.caseBlock.clauses) this.visitChildren(clause, nesting + 1);
	}

	visitConditional(node, nesting) {
		this.addStructural(nesting);
		this.visit(node.condition, nesting);
		for (const branch of [node.whenTrue, node.whenFalse]) {
			// SonarJS quirk, mirrored so the numbers match: a function that is itself a branch
			// (`a ? () => x : y`) leaves the enclosing function one nesting level deeper for
			// every increment after it.
			if (isFunctionUnit(skipParentheses(branch))) this.leakedNesting += 1;
			this.visit(branch, nesting + 1);
		}
	}

	flattenLogical(node) {
		const current = skipParentheses(node);
		if (!isLogicalExpression(current)) return [];
		this.handledLogical.add(current);
		return [
			...this.flattenLogical(current.left),
			current,
			...this.flattenLogical(current.right),
		];
	}

	countsOperator(operator) {
		if (this.options.countOrAndNullishSequences) return true;
		return operator !== K.BarBarToken && operator !== K.QuestionQuestionToken;
	}

	/** +1 per run of the same operator in a flattened `&&`/`||`/`??` chain (Sonar counts `&&` only). */
	countLogical(node) {
		if (parentSkippingParentheses(node)?.kind === K.JsxExpression) {
			const chain = jsxShortCircuitChain(node, node);
			if (chain) {
				for (const part of chain) this.handledLogical.add(part);
				return;
			}
		}
		if (this.handledLogical.has(node)) return;
		let previous = null;
		for (const current of this.flattenLogical(node)) {
			const operator = current.operatorToken.kind;
			if (this.countsOperator(operator) && previous !== operator) this.total += 1;
			previous = operator;
		}
	}
}

function cognitiveComplexity(fn, options = DEFAULT_METRIC_OPTIONS.cognitive) {
	const counter = new CognitiveCounter(fn, options);
	counter.visitChildren(fn, 0);
	return counter.total;
}

// --- Token walk: Halstead difficulty and NCLOC -------------------------------------------

const OPERAND_KINDS = new Set([
	K.Identifier,
	K.PrivateIdentifier,
	K.NumericLiteral,
	K.BigIntLiteral,
	K.StringLiteral,
	K.RegularExpressionLiteral,
	K.NoSubstitutionTemplateLiteral,
	K.TemplateHead,
	K.TemplateMiddle,
	K.TemplateTail,
	K.JsxText,
	K.TrueKeyword,
	K.FalseKeyword,
	K.NullKeyword,
	K.ThisKeyword,
	K.SuperKeyword,
]);
/** Closing halves of pairs are counted with their opener; statement terminators are noise. */
const IGNORED_TOKEN_KINDS = new Set([
	K.CloseParenToken,
	K.CloseBracketToken,
	K.CloseBraceToken,
	K.SemicolonToken,
	K.EndOfFileToken,
]);
const TYPE_DECLARATION_KINDS = new Set([
	K.TypeParameter,
	K.InterfaceDeclaration,
	K.TypeAliasDeclaration,
]);
const TYPE_LEAD_TOKENS = new Set([
	K.ColonToken,
	K.AsKeyword,
	K.SatisfiesKeyword,
	K.LessThanToken,
	K.QuestionToken,
	K.ExclamationToken,
]);

function isToken(node) {
	return node.kind >= K.FirstToken && node.kind <= K.LastToken;
}

function isJsDoc(node) {
	return node.kind >= K.FirstJSDocNode && node.kind <= K.LastJSDocNode;
}

function isTypeOnlyNode(node, sourceFile) {
	if (node.parent?.kind === K.VoidExpression) return false;
	if (ts.isTypeNode(node) || TYPE_DECLARATION_KINDS.has(node.kind)) return true;
	if (node.kind !== K.SyntaxList) return false;
	const items = node.getChildren(sourceFile).filter((child) => child.kind !== K.CommaToken);
	return items.length > 0 && items.every((child) => isTypeOnlyNode(child, sourceFile));
}

/** Whether `children[index]` is TypeScript-only syntax (an annotation, type arguments, `as T`, `x!`). */
function isTypeSyntax(parent, children, index, sourceFile) {
	const child = children[index];
	if (isTypeOnlyNode(child, sourceFile)) return true;
	if (parent.kind === K.NonNullExpression && child.kind === K.ExclamationToken) return true;
	const next = children[index + 1];
	if (TYPE_LEAD_TOKENS.has(child.kind) && next && isTypeOnlyNode(next, sourceFile)) return true;
	const previous = children[index - 1];
	return child.kind === K.GreaterThanToken && previous && isTypeOnlyNode(previous, sourceFile);
}

function addTokenLines(token, sourceFile, lines) {
	const start = token.getStart(sourceFile);
	if (token.kind === K.JsxText) {
		const text = token.getText(sourceFile);
		const firstLine = sourceFile.getLineAndCharacterOfPosition(start).line;
		text.split("\n").forEach((line, offset) => {
			if (line.trim()) lines.add(firstLine + offset);
		});
		return;
	}
	const first = sourceFile.getLineAndCharacterOfPosition(start).line;
	const last = sourceFile.getLineAndCharacterOfPosition(token.end).line;
	for (let line = first; line <= last; line++) lines.add(line);
}

function createHalsteadCounts() {
	return { operators: new Map(), operands: new Map() };
}

function bump(map, key) {
	map.set(key, (map.get(key) ?? 0) + 1);
}

function recordHalsteadToken(token, sourceFile, counts) {
	if (IGNORED_TOKEN_KINDS.has(token.kind)) return;
	if (token.kind === K.JsxText && token.containsOnlyTriviaWhiteSpaces) return;
	const text = token.getText(sourceFile);
	if (OPERAND_KINDS.has(token.kind)) bump(counts.operands, text);
	else bump(counts.operators, text);
}

function sumValues(map) {
	let total = 0;
	for (const value of map.values()) total += value;
	return total;
}

/** D = (n1 / 2) × (N2 / n2); 0 when the function has no operands. */
function halsteadFromCounts(counts) {
	const n1 = counts.operators.size;
	const n2 = counts.operands.size;
	const N1 = sumValues(counts.operators);
	const N2 = sumValues(counts.operands);
	const difficulty = n2 === 0 ? 0 : (n1 / 2) * (N2 / n2);
	return { n1, n2, N1, N2, difficulty };
}

/**
 * Walks every token once: all tokens mark NCLOC lines; tokens inside a function body that are
 * not TypeScript-only syntax feed that function's Halstead counts. Nested functions own their
 * body; a function's parameters, name and signature belong to no unit.
 */
function walkTokens(node, sourceFile, state, unit, typeOnly) {
	if (node.kind === K.EndOfFileToken) return;
	if (isToken(node)) {
		addTokenLines(node, sourceFile, state.lines);
		if (unit && !typeOnly) recordHalsteadToken(node, sourceFile, state.halstead.get(unit));
		return;
	}
	const children = node.getChildren(sourceFile);
	const ownsBody = isFunctionUnit(node);
	for (let index = 0; index < children.length; index++) {
		const child = children[index];
		if (isJsDoc(child)) continue;
		let childUnit = unit;
		if (ownsBody) childUnit = child === node.body ? node : null;
		const childTypeOnly = typeOnly || isTypeSyntax(node, children, index, sourceFile);
		walkTokens(child, sourceFile, state, childUnit, childTypeOnly);
	}
}

// --- Naming ------------------------------------------------------------------------------

function propertyNameText(name, sourceFile) {
	if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name)) return name.text;
	if (ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
	return name.getText(sourceFile);
}

function enclosingClassName(node) {
	const owner = node.parent;
	if (owner && (ts.isClassDeclaration(owner) || ts.isClassExpression(owner))) {
		return owner.name?.text ?? "<class>";
	}
	return null;
}

const ACCESSOR_PREFIX = new Map([
	[K.GetAccessor, "get "],
	[K.SetAccessor, "set "],
]);

function memberName(fn, sourceFile) {
	const owner = enclosingClassName(fn);
	const local = fn.kind === K.Constructor ? "constructor" : propertyNameText(fn.name, sourceFile);
	const accessor = ACCESSOR_PREFIX.get(fn.kind) ?? "";
	const qualifier = owner ? `${owner}.` : "";
	return `${accessor}${qualifier}${local}`;
}

function shorten(text, max = 40) {
	const singleLine = text.replaceAll(/\s+/g, " ");
	return singleLine.length > max ? `${singleLine.slice(0, max - 1)}…` : singleLine;
}

/** `useEffect`, `items.map`, `….then`: a callee short enough to name a callback by. */
function calleeLabel(callee, sourceFile) {
	if (!ts.isPropertyAccessExpression(callee)) return shorten(callee.getText(sourceFile));
	const target = callee.expression;
	const simple = ts.isIdentifier(target) || target.kind === K.ThisKeyword;
	return `${simple ? target.getText(sourceFile) : "…"}.${callee.name.text}`;
}

function contextualName(fn, sourceFile) {
	let parent = fn.parent;
	while (parent && (ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent))) {
		parent = parent.parent;
	}
	if (!parent) return "<anonymous>";
	if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)) {
		return propertyNameText(parent.name, sourceFile);
	}
	if (ts.isPropertyDeclaration(parent)) return memberName(parent, sourceFile);
	if (ts.isBinaryExpression(parent)) return shorten(parent.left.getText(sourceFile));
	if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
		return `${calleeLabel(parent.expression, sourceFile)}(…) callback`;
	}
	if (ts.isJsxExpression(parent) && parent.parent && ts.isJsxAttribute(parent.parent)) {
		return `${parent.parent.name.getText(sourceFile)} handler`;
	}
	if (ts.isExportAssignment(parent)) return "default export";
	return "<anonymous>";
}

function functionName(fn, sourceFile) {
	if (fn.kind === K.FunctionDeclaration) return fn.name?.text ?? "default export";
	if (fn.kind === K.FunctionExpression || fn.kind === K.ArrowFunction) {
		return fn.name?.text ?? contextualName(fn, sourceFile);
	}
	return memberName(fn, sourceFile);
}

// --- Source analysis ---------------------------------------------------------------------

function scriptKindFor(fileName) {
	if (fileName.endsWith(".tsx")) return ts.ScriptKind.TSX;
	if (/\.[mc]?ts$/.test(fileName)) return ts.ScriptKind.TS;
	if (fileName.endsWith(".jsx")) return ts.ScriptKind.JSX;
	return ts.ScriptKind.JS;
}

function lineOf(sourceFile, position) {
	return sourceFile.getLineAndCharacterOfPosition(position).line + 1;
}

function collectUnits(sourceFile) {
	const units = [];
	const visit = (node, parentUnit) => {
		let owner = parentUnit;
		if (isFunctionUnit(node)) {
			const local = functionName(node, sourceFile);
			owner = {
				node,
				name: parentUnit ? `${parentUnit.name} › ${local}` : local,
				startLine: lineOf(sourceFile, node.getStart(sourceFile)),
				endLine: lineOf(sourceFile, node.end),
				nested: [],
			};
			parentUnit?.nested.push(owner);
			units.push(owner);
		}
		ts.forEachChild(node, (child) => visit(child, owner));
	};
	visit(sourceFile, null);
	return units;
}

/**
 * Analyses one file. Returns `{ ncloc, functions }`; each function has its name, 1-based line
 * range, the line ranges of functions nested in it, and its metrics.
 */
export function analyzeSource(text, fileName, options = DEFAULT_METRIC_OPTIONS) {
	const sourceFile = ts.createSourceFile(
		fileName,
		text,
		ts.ScriptTarget.Latest,
		true,
		scriptKindFor(fileName),
	);
	const units = collectUnits(sourceFile);
	const state = { lines: new Set(), halstead: new Map() };
	for (const unit of units) state.halstead.set(unit.node, createHalsteadCounts());
	walkTokens(sourceFile, sourceFile, state, null, false);

	const functions = units.map((unit) => {
		const halstead = halsteadFromCounts(state.halstead.get(unit.node));
		return {
			name: unit.name,
			startLine: unit.startLine,
			endLine: unit.endLine,
			nestedRanges: unit.nested.map((inner) => [inner.startLine, inner.endLine]),
			cyclomatic: cyclomaticComplexity(unit.node, options.cyclomatic),
			cognitive: cognitiveComplexity(unit.node, options.cognitive),
			halstead: {
				difficulty: Math.round(halstead.difficulty * 100) / 100,
				n1: halstead.n1,
				n2: halstead.n2,
				N1: halstead.N1,
				N2: halstead.N2,
			},
		};
	});
	return { ncloc: state.lines.size, functions };
}

/** Swift files count toward the file-size gate only; their functions are not measured. */
export function analyzeFiles(files, options = DEFAULT_METRIC_OPTIONS, root = REPO_ROOT) {
	return files.map((file) => {
		const text = fs.readFileSync(path.join(root, file), "utf8");
		if (file.endsWith(".swift")) return { file, ncloc: swiftNcloc(text), functions: [] };
		return { file, ...analyzeSource(text, file, options) };
	});
}
