import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const localesDir = path.join(root, "src", "i18n", "locales");

function listLocaleDirs(dir) {
	return fs
		.readdirSync(dir)
		.filter((entry) => fs.statSync(path.join(dir, entry)).isDirectory())
		.sort((left, right) => left.localeCompare(right));
}

function loadJson(filePath) {
	try {
		return JSON.parse(fs.readFileSync(filePath, "utf8"));
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`i18n-check: failed to load ${path.relative(root, filePath)}: ${message}`);
	}
}

function collectKeyValues(obj, prefix = "", map = new Map()) {
	if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
		if (prefix) map.set(prefix, obj);
		return map;
	}

	const keys = Object.keys(obj);
	if (keys.length === 0) {
		if (prefix) map.set(prefix, obj);
		return map;
	}

	for (const key of keys) {
		const nextPrefix = prefix ? `${prefix}.${key}` : key;
		const value = obj[key];
		if (value && typeof value === "object" && !Array.isArray(value)) {
			collectKeyValues(value, nextPrefix, map);
		} else {
			map.set(nextPrefix, value);
		}
	}
	return map;
}

function extractPlaceholders(value) {
	if (typeof value !== "string") return "";
	return [...value.matchAll(/\{\{\s*(\w+)\s*\}\}/g)]
		.map((match) => match[1])
		.sort()
		.join(",");
}

function checkLocaleNamespace(locale, namespaceFile, baseEntries) {
	const localeFile = path.join(localesDir, locale, namespaceFile);
	if (!fs.existsSync(localeFile)) {
		console.error(`i18n-check: missing namespace file ${locale}/${namespaceFile}`);
		return true;
	}

	const localeEntries = collectKeyValues(loadJson(localeFile));
	let failed = false;

	for (const [key, baseValue] of baseEntries) {
		if (!localeEntries.has(key)) {
			console.error(`i18n-check: missing key ${locale}/${namespaceFile}:${key}`);
			failed = true;
			continue;
		}
		const expected = extractPlaceholders(baseValue);
		const actual = extractPlaceholders(localeEntries.get(key));
		if (expected !== actual) {
			console.error(
				`i18n-check: placeholder mismatch ${locale}/${namespaceFile}:${key} (expected [${expected}], got [${actual}])`,
			);
			failed = true;
		}
	}

	for (const key of localeEntries.keys()) {
		if (!baseEntries.has(key)) {
			console.error(`i18n-check: extra key ${locale}/${namespaceFile}:${key}`);
			failed = true;
		}
	}

	return failed;
}

const locales = listLocaleDirs(localesDir);

if (!locales.includes("en")) {
	console.error('i18n-check: expected base locale directory "en"');
	process.exit(1);
}

const baseLocaleDir = path.join(localesDir, "en");
const namespaceFiles = fs
	.readdirSync(baseLocaleDir)
	.filter((file) => file.endsWith(".json"))
	.sort((left, right) => left.localeCompare(right));

let hasErrors = false;
let totalKeys = 0;

for (const namespaceFile of namespaceFiles) {
	const baseEntries = collectKeyValues(loadJson(path.join(baseLocaleDir, namespaceFile)));
	totalKeys += baseEntries.size;

	for (const locale of locales) {
		if (locale === "en") continue;
		if (checkLocaleNamespace(locale, namespaceFile, baseEntries)) {
			hasErrors = true;
		}
	}
}

if (hasErrors) {
	process.exit(1);
}

console.log(
	`i18n-check: ${locales.length} locales × ${totalKeys} keys are structurally consistent`,
);
