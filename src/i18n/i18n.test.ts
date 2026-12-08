import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_LANGUAGE_LABELS, type AppLocale, I18N_NAMESPACES, SUPPORTED_LOCALES } from "./config";
import { normalizeLocale, resolveSystemLocale } from "./locale";
import { I18N_MESSAGES } from "./messages";

const EXPECTED_FLEET_LOCALES: readonly AppLocale[] = [
	"en",
	"cs",
	"de",
	"es",
	"fr",
	"hu",
	"it",
	"ja",
	"ko",
	"nl",
	"pl",
	"pt-BR",
	"ru",
	"sv",
	"tr",
	"uk",
	"zh-CN",
	"zh-TW",
];

function flattenStrings(obj: Record<string, unknown>, prefix = ""): Map<string, string> {
	const entries = new Map<string, string>();
	for (const [key, value] of Object.entries(obj)) {
		const fullKey = prefix ? `${prefix}.${key}` : key;
		if (value && typeof value === "object" && !Array.isArray(value)) {
			for (const [childKey, childValue] of flattenStrings(
				value as Record<string, unknown>,
				fullKey,
			)) {
				entries.set(childKey, childValue);
			}
		} else if (typeof value === "string") {
			entries.set(fullKey, value);
		}
	}
	return entries;
}

function placeholders(text: string): string[] {
	return [...text.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((match) => match[1]).sort();
}

describe("i18n configuration and bundles", () => {
	it("supports all 18 fleet baseline locales matching the locales directory", () => {
		expect(SUPPORTED_LOCALES).toHaveLength(18);
		expect([...SUPPORTED_LOCALES].sort()).toEqual([...EXPECTED_FLEET_LOCALES].sort());

		const localesDir = path.resolve(__dirname, "locales");
		const dirs = fs
			.readdirSync(localesDir)
			.filter((entry) => fs.statSync(path.join(localesDir, entry)).isDirectory())
			.sort();
		expect(dirs).toEqual([...SUPPORTED_LOCALES].sort());
	});

	it("defines native autonyms for all 18 locales", () => {
		expect(Object.keys(APP_LANGUAGE_LABELS).sort()).toEqual([...SUPPORTED_LOCALES].sort());
		expect(APP_LANGUAGE_LABELS.cs).toBe("Čeština");
		expect(APP_LANGUAGE_LABELS.hu).toBe("Magyar");
		expect(APP_LANGUAGE_LABELS.ja).toBe("日本語");
		expect(APP_LANGUAGE_LABELS.pl).toBe("Polski");
		expect(APP_LANGUAGE_LABELS.sv).toBe("Svenska");
		expect(APP_LANGUAGE_LABELS.tr).toBe("Türkçe");
		expect(APP_LANGUAGE_LABELS.uk).toBe("Українська");
		expect(APP_LANGUAGE_LABELS["zh-CN"]).toBe("简体中文");
		expect(APP_LANGUAGE_LABELS["zh-TW"]).toBe("繁體中文");
	});

	it("loads all 7 namespaces with identical keys and placeholders for all 18 locales", () => {
		for (const namespace of I18N_NAMESPACES) {
			const englishEntries = flattenStrings(I18N_MESSAGES.en[namespace]);
			expect(englishEntries.size).toBeGreaterThan(0);

			for (const locale of SUPPORTED_LOCALES) {
				const localeEntries = flattenStrings(I18N_MESSAGES[locale][namespace]);
				expect([...localeEntries.keys()].sort(), `${locale}/${namespace} keys`).toEqual(
					[...englishEntries.keys()].sort(),
				);

				for (const [key, enValue] of englishEntries) {
					const locValue = localeEntries.get(key) ?? "";
					expect(
						locValue.trim().length,
						`${locale}/${namespace}:${key} non-empty`,
					).toBeGreaterThan(0);
					expect(
						placeholders(locValue),
						`${locale}/${namespace}:${key} placeholders`,
					).toEqual(placeholders(enValue));
				}
			}
		}
	});
});

describe("normalizeLocale and resolveSystemLocale", () => {
	it.each<[string, AppLocale]>([
		["en", "en"],
		["en-US", "en"],
		["cs", "cs"],
		["cs-CZ", "cs"],
		["CS-cz", "cs"],
		["hu", "hu"],
		["hu-HU", "hu"],
		["ja", "ja"],
		["ja-JP", "ja"],
		["pl", "pl"],
		["pl-PL", "pl"],
		["sv", "sv"],
		["sv-SE", "sv"],
		["sv-FI", "sv"],
		["tr", "tr"],
		["tr-TR", "tr"],
		["uk", "uk"],
		["uk-UA", "uk"],
		["de-DE", "de"],
		["pt-br", "pt-BR"],
		["zh-Hans-CN", "zh-CN"],
		["zh-Hans", "zh-CN"],
		["zh-Hans-SG", "zh-CN"],
		["zh-Hant", "zh-TW"],
		["zh-Hant-TW", "zh-TW"],
		["zh-Hant-HK", "zh-TW"],
		["zh-Hant-MO", "zh-TW"],
		["zh-Hant-US", "zh-TW"],
		["zh-HK", "zh-TW"],
		["zh-hk", "zh-TW"],
		["zh-MO", "zh-TW"],
		["zh", "zh-CN"],
		["sw-KE", "en"],
	])("maps %s to %s", (input, expected) => {
		expect(normalizeLocale(input)).toBe(expected);
	});

	it("resolves the first supported locale from system preferences", () => {
		expect(resolveSystemLocale(["sw-KE", "uk-UA", "de-DE"])).toBe("uk");
		expect(resolveSystemLocale(["en-GB", "ja-JP"])).toBe("en");
		expect(resolveSystemLocale(["", null, undefined, "pl-PL"])).toBe("pl");
		expect(resolveSystemLocale(["sw-KE"])).toBe("en");
	});
});
