import { type AppLocale, DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./config";

function isSupportedLocale(locale: string): locale is AppLocale {
	return SUPPORTED_LOCALES.includes(locale as AppLocale);
}

function resolveChineseLocale(parts: readonly string[]): AppLocale | null {
	const subtags = parts.slice(1).map((part) => part.toLowerCase());
	if (subtags.includes("hans")) {
		return "zh-CN";
	}
	if (subtags.includes("hant") || subtags.includes("hk") || subtags.includes("mo")) {
		return "zh-TW";
	}
	return null;
}

export function normalizeLocale(locale: string | null | undefined): AppLocale {
	if (!locale) {
		return DEFAULT_LOCALE;
	}

	// Exact match first (e.g. "zh-CN")
	if (isSupportedLocale(locale)) return locale;

	// Canonicalize case (e.g. "zh-cn" → "zh-CN")
	const canonical = SUPPORTED_LOCALES.find((l) => l.toLowerCase() === locale.toLowerCase());
	if (canonical) return canonical;

	// Handle extended subtags like "zh-Hans-CN" → try "zh-CN"
	const parts = locale.split("-");
	const region = parts.at(-1);
	if (parts.length >= 3 && region !== undefined) {
		const langRegion = `${parts[0]}-${region}`;
		const canonicalRegion = SUPPORTED_LOCALES.find(
			(l) => l.toLowerCase() === langRegion.toLowerCase(),
		);
		if (canonicalRegion) {
			return canonicalRegion;
		}
	}

	// Traditional Chinese script/region subtags (zh-Hant*, zh-HK, zh-MO) → zh-TW
	const lang = parts[0].toLowerCase();
	if (lang === "zh") {
		const chineseLocale = resolveChineseLocale(parts);
		if (chineseLocale) return chineseLocale;
	}

	// Language-only fallback (e.g. "zh" matches "zh-CN", "cs-CZ" matches "cs")
	const byLang = SUPPORTED_LOCALES.find((l) => l.split("-")[0].toLowerCase() === lang);
	if (byLang) return byLang;

	return DEFAULT_LOCALE;
}

export function resolveSystemLocale(
	preferredLocales: readonly (string | null | undefined)[],
): AppLocale {
	for (const locale of preferredLocales) {
		if (typeof locale !== "string" || locale.trim().length === 0) {
			continue;
		}

		const normalized = normalizeLocale(locale);
		if (normalized !== DEFAULT_LOCALE || locale.toLowerCase().startsWith(DEFAULT_LOCALE)) {
			return normalized;
		}
	}

	return DEFAULT_LOCALE;
}
