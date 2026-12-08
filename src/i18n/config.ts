export const DEFAULT_LOCALE = "en" as const;

export const SUPPORTED_LOCALES = [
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
] as const;

export const I18N_NAMESPACES = [
	"common",
	"launch",
	"editor",
	"timeline",
	"settings",
	"dialogs",
	"shortcuts",
] as const;

export type AppLocale = (typeof SUPPORTED_LOCALES)[number];
export type I18nNamespace = (typeof I18N_NAMESPACES)[number];

export const APP_LANGUAGE_LABELS: Record<AppLocale, string> = {
	en: "English",
	cs: "Čeština",
	de: "Deutsch",
	es: "Español",
	fr: "Français",
	hu: "Magyar",
	it: "Italiano",
	ja: "日本語",
	ko: "한국어",
	nl: "Nederlands",
	pl: "Polski",
	"pt-BR": "Português",
	ru: "Русский",
	sv: "Svenska",
	tr: "Türkçe",
	uk: "Українська",
	"zh-CN": "简体中文",
	"zh-TW": "繁體中文",
};
