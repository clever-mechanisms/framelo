import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import {
	PreferenceFolderRow,
	PreferenceGroup,
	PreferencePage,
	PreferenceRow,
} from "@/components/ui/PreferenceLayout";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { useTheme } from "@/contexts/ThemeContext";
import type { AppLocale } from "@/i18n/config";
import { APP_LANGUAGE_LABELS, SUPPORTED_LOCALES } from "@/i18n/config";
import type { AppShellPreferences } from "../../../../../shared/domain/appShell";
import { useRevealLabel } from "./useRevealLabel";

function OnboardingPreference({ onShowOnboarding }: { onShowOnboarding: () => void }) {
	const tSettings = useScopedT("settings");
	return (
		<PreferenceRow
			title={tSettings("preferences.general.onboarding", "Onboarding")}
			description={tSettings(
				"preferences.general.onboardingDescription",
				"Go through the welcome and permission setup again.",
			)}
		>
			<Button variant="secondary" size="sm" onClick={onShowOnboarding}>
				{tSettings("preferences.general.showOnboarding", "Show onboarding")}
			</Button>
		</PreferenceRow>
	);
}

function AppearancePreference() {
	const tSettings = useScopedT("settings");
	const { preference, setPreference } = useTheme();
	const label = tSettings("preferences.general.appearance", "Appearance");
	return (
		<PreferenceRow title={label}>
			<ChoiceGroup
				type="single"
				aria-label={label}
				value={preference}
				onValueChange={(value) => {
					if (value === "light" || value === "dark" || value === "system")
						setPreference(value);
				}}
				variant="segmented"
				size="sm"
			>
				<ChoiceItem value="light" className="min-w-16">
					{tSettings("preferences.general.light", "Light")}
				</ChoiceItem>
				<ChoiceItem value="dark" className="min-w-16">
					{tSettings("preferences.general.dark", "Dark")}
				</ChoiceItem>
				<ChoiceItem value="system" className="min-w-16">
					{tSettings("preferences.general.system", "System")}
				</ChoiceItem>
			</ChoiceGroup>
		</PreferenceRow>
	);
}

function LanguagePreference() {
	const { locale, setLocale, t } = useI18n();
	const label = t("common.app.language", "Language");
	return (
		<PreferenceRow title={label}>
			<Select
				aria-label={label}
				value={locale}
				onValueChange={(value) => setLocale(value as AppLocale)}
			>
				<SelectTrigger className="h-8 min-h-8 w-44">
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					{SUPPORTED_LOCALES.map((candidateLocale) => (
						<SelectItem key={candidateLocale} value={candidateLocale}>
							{APP_LANGUAGE_LABELS[candidateLocale]}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</PreferenceRow>
	);
}

function MenuBarPreferences() {
	const t = useScopedT("settings");
	const [prefs, setPrefs] = useState<AppShellPreferences | null>(null);
	const [busy, setBusy] = useState(false);
	useEffect(() => {
		void window.electronAPI
			.getAppShellPreferences()
			.then(setPrefs)
			.catch((error) => toast.error(String(error)));
	}, []);
	const update = async (patch: Partial<AppShellPreferences>) => {
		setBusy(true);
		try {
			setPrefs(await window.electronAPI.setAppShellPreferences(patch));
		} catch (error) {
			toast.error(String(error));
		} finally {
			setBusy(false);
		}
	};
	const rows = [
		["menuBarIconEnabled", t("preferences.general.menuBarIcon", "Show menu bar icon")],
		["hideDockWhenIdle", t("preferences.general.hideDock", "Hide Dock icon when idle")],
		["launchAtLogin", t("preferences.general.launchAtLogin", "Launch at login")],
	] as const;
	const description = prefs?.menuBarIconEnabled
		? t(
				"preferences.general.hideDockDescription",
				"The Dock icon reappears when the Editor, Library, or Preferences is open.",
			)
		: t(
				"preferences.general.hideDockDisabled",
				"Turn on the menu bar icon to hide the Dock icon when idle.",
			);
	return (
		<PreferenceGroup title={t("preferences.general.menuBarStartup", "Menu bar & startup")}>
			{rows.map(([key, title]) => (
				<PreferenceRow
					key={key}
					title={title}
					description={key === "hideDockWhenIdle" ? description : undefined}
				>
					<Switch
						aria-label={title}
						checked={prefs?.[key] ?? key === "menuBarIconEnabled"}
						disabled={
							!prefs ||
							busy ||
							(key === "hideDockWhenIdle" && !prefs.menuBarIconEnabled)
						}
						onCheckedChange={(value) => void update({ [key]: value })}
					/>
				</PreferenceRow>
			))}
		</PreferenceGroup>
	);
}

/** Preferences > General: appearance, language, onboarding and the projects folder. */
export function GeneralPreferences({ onShowOnboarding }: { onShowOnboarding?: () => void }) {
	const tSettings = useScopedT("settings");
	const revealLabel = useRevealLabel();
	const [projects, setProjects] = useState("");
	useEffect(() => {
		let active = true;
		void window.electronAPI
			.getProjectsDirectory?.()
			.then((result) => {
				if (active && result?.success && result.path) setProjects(result.path);
			})
			.catch(() => undefined);
		return () => {
			active = false;
		};
	}, []);
	return (
		<PreferencePage title={tSettings("preferences.sections.general", "General")}>
			<PreferenceGroup>
				<AppearancePreference />
				<LanguagePreference />
				{onShowOnboarding && <OnboardingPreference onShowOnboarding={onShowOnboarding} />}
			</PreferenceGroup>
			{typeof navigator !== "undefined" && /Mac/.test(navigator.platform) && (
				<MenuBarPreferences />
			)}
			<PreferenceGroup
				title={tSettings("preferences.general.whereProjectsGo", "Where projects are saved")}
				footer={
					<p className="text-xs text-muted">
						{tSettings(
							"preferences.general.projectsFolderDescription",
							"Named projects save here automatically. Previews refresh when you return to Home.",
						)}
					</p>
				}
			>
				<PreferenceFolderRow
					label={tSettings("preferences.general.projectsFolder", "Projects folder")}
					path={projects}
					placeholder={tSettings("preferences.folder.loading", "Loading…")}
				>
					<Button
						variant="secondary"
						size="sm"
						onClick={async () => {
							try {
								const result = await window.electronAPI.getProjectsDirectory();
								if (!result.success || !result.path)
									throw new Error(
										tSettings(
											"preferences.folder.openFailed",
											"Could not open the folder.",
										),
									);
								setProjects(result.path);
								await window.electronAPI.revealInFolder(result.path);
							} catch (error) {
								toast.error(error instanceof Error ? error.message : String(error));
							}
						}}
					>
						{revealLabel}
					</Button>
				</PreferenceFolderRow>
			</PreferenceGroup>
		</PreferencePage>
	);
}
