// Unused class members via the TypeScript language service (knip 6 dropped this check).
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { findFiles, REPO_ROOT } from "./files.mjs";

const K = ts.SyntaxKind;
const MEMBER_KINDS = new Set([
	K.MethodDeclaration,
	K.PropertyDeclaration,
	K.GetAccessor,
	K.SetAccessor,
]);
/** Files whose references count as uses: tests and Playwright specs exercise members too. */
const REFERENCE_FILES = {
	include: ["src/**/*.{ts,tsx}", "electron/**/*.ts", "shared/**/*.ts", "tests/**/*.{ts,tsx}"],
	exclude: ["**/*.d.ts"],
};

function createLanguageService(root, extraFiles) {
	const configPath = path.join(root, "tsconfig.json");
	const parsed = ts.getParsedCommandLineOfConfigFile(
		configPath,
		{},
		{
			...ts.sys,
			onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
				throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
			},
		},
	);
	const fileNames = [
		...new Set([...parsed.fileNames, ...extraFiles.map((file) => path.join(root, file))]),
	];
	const snapshots = new Map();
	const host = {
		getScriptFileNames: () => fileNames,
		getScriptVersion: () => "1",
		getScriptSnapshot(fileName) {
			if (!snapshots.has(fileName)) {
				snapshots.set(
					fileName,
					fs.existsSync(fileName)
						? ts.ScriptSnapshot.fromString(fs.readFileSync(fileName, "utf8"))
						: undefined,
				);
			}
			return snapshots.get(fileName);
		},
		getCurrentDirectory: () => root,
		getCompilationSettings: () => ({ ...parsed.options, noEmit: true }),
		getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
		fileExists: ts.sys.fileExists,
		readFile: ts.sys.readFile,
		readDirectory: ts.sys.readDirectory,
		directoryExists: ts.sys.directoryExists,
		getDirectories: ts.sys.getDirectories,
	};
	return ts.createLanguageService(host, ts.createDocumentRegistry());
}

function hasModifier(node, kind) {
	return ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false;
}

function hasPublicTag(node) {
	return ts.getJSDocTags(node).some((tag) => tag.tagName.text === "public");
}

/** Members worth checking: named, not private (tsc's noUnusedLocals covers those), not overrides. */
function isCandidateMember(member) {
	if (!MEMBER_KINDS.has(member.kind) || !member.name) return false;
	if (!ts.isIdentifier(member.name)) return false;
	if (hasModifier(member, K.PrivateKeyword) || hasModifier(member, K.OverrideKeyword))
		return false;
	if (hasModifier(member, K.AbstractKeyword) || hasModifier(member, K.DeclareKeyword))
		return false;
	return !hasPublicTag(member);
}

function collectMembers(sourceFile) {
	const members = [];
	const visit = (node) => {
		if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
			const className = node.name?.text ?? "<class>";
			for (const member of node.members) {
				if (isCandidateMember(member)) members.push({ className, member });
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sourceFile);
	return members;
}

function isLibraryDefinition(definition) {
	return /[\\/]node_modules[\\/]/.test(definition.fileName);
}

/**
 * A member is unused when nothing outside its own declaration refers to it, or when it is
 * only ever written (setters excepted). Members that implement or override a library type
 * (React lifecycle methods, Pixi filter hooks, `toString`) count as used.
 */
function memberUsage(service, fileName, member) {
	const referenced = service.findReferences(fileName, member.name.getStart()) ?? [];
	if (referenced.some((symbol) => isLibraryDefinition(symbol.definition))) return "used";
	const references = referenced
		.flatMap((symbol) => symbol.references)
		.filter((ref) => !ref.isDefinition);
	if (references.length === 0) return "unused";
	if (member.kind === K.SetAccessor) return "used";
	return references.some((ref) => !ref.isWriteAccess) ? "used" : "write-only";
}

/** Returns `[{ file, line, className, member, kind }]` for unused members in `files`. */
export function findUnusedClassMembers(files, root = REPO_ROOT) {
	const referenceFiles = findFiles(REFERENCE_FILES, root);
	const service = createLanguageService(root, [...files, ...referenceFiles]);
	const program = service.getProgram();
	const unused = [];
	for (const file of files) {
		const sourceFile = program.getSourceFile(path.join(root, file));
		if (!sourceFile) continue;
		for (const { className, member } of collectMembers(sourceFile)) {
			const usage = memberUsage(service, sourceFile.fileName, member);
			if (usage === "used") continue;
			unused.push({
				file,
				line: sourceFile.getLineAndCharacterOfPosition(member.name.getStart()).line + 1,
				className,
				member: member.name.text,
				kind: usage,
			});
		}
	}
	return unused;
}
