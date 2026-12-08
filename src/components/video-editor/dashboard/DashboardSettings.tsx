import { type ComponentType, createContext, useContext, useState } from "react";
import { RecordingPermissionsSettings } from "@/components/onboarding/RecordingPermissionsSettings";
import { Button } from "@/components/ui/button";
import {
	ArrowClockwise,
	CheckCircleIcon,
	GearSix,
	Info,
	Keyboard,
	MagicWand,
	VideoCamera,
} from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import { AboutPreferences } from "./preferences/AboutPreferences";
import { DeveloperPreferences } from "./preferences/DeveloperPreferences";
import { GeneralPreferences } from "./preferences/GeneralPreferences";
import { RecordingPreferences } from "./preferences/RecordingPreferences";
import { ShortcutsPreferences } from "./preferences/ShortcutsPreferences";
import { UpdatesPreferences } from "./preferences/UpdatesPreferences";
import { sidebarRowClass } from "./useDashboardModel";

/** What the editor hands the Preferences page: the onboarding trigger. */
export type DashboardSettingsContextValue = {
	onShowOnboarding?: () => void;
};

export const DashboardSettingsContext = createContext<DashboardSettingsContextValue>({});

const PREFERENCE_SECTIONS = [
	"general",
	"recording",
	"shortcuts",
	"permissions",
	"updates",
	"about",
	"developer",
] as const;
export type PreferenceSection = (typeof PREFERENCE_SECTIONS)[number];

const SECTION_ICONS: Record<
	PreferenceSection,
	ComponentType<{ className?: string; weight?: "regular" | "fill" }>
> = {
	general: GearSix,
	recording: VideoCamera,
	shortcuts: Keyboard,
	permissions: CheckCircleIcon,
	updates: ArrowClockwise,
	about: Info,
	developer: MagicWand,
};

const SECTION_FALLBACKS: Record<PreferenceSection, string> = {
	general: "General",
	recording: "Recording",
	shortcuts: "Keyboard shortcuts",
	permissions: "Permissions",
	updates: "Updates",
	about: "About Framelo",
	developer: "Developer",
};

/** Sections in the list; Developer exists only in development builds. */
function getPreferenceSections(dev: boolean): PreferenceSection[] {
	return PREFERENCE_SECTIONS.filter((section) => dev || section !== "developer");
}

/** Home > Preferences: app-wide settings, grouped like a system preferences window. */
export function DashboardSettings() {
	const { onShowOnboarding } = useContext(DashboardSettingsContext);
	const tSettings = useScopedT("settings");
	const sections = getPreferenceSections(import.meta.env.DEV);
	const [selected, setSelected] = useState<PreferenceSection>("general");
	const active = sections.includes(selected) ? selected : sections[0];
	const label = (section: PreferenceSection) =>
		tSettings(`preferences.sections.${section}`, SECTION_FALLBACKS[section]);
	const title = tSettings("preferences.title", "Preferences");

	return (
		<section aria-label={title} className="dashboard-settings py-10">
			<h1 className="mb-8 text-base font-semibold tracking-tight">{title}</h1>
			{/* Below lg the window can be 800px wide: a tighter gap leaves room for the rows. */}
			<div className="flex items-start gap-6 lg:gap-10">
				<nav
					aria-label={tSettings("preferences.sectionsLabel", "Preferences sections")}
					// Sticks 24px below the card's top edge, the page's own rhythm, never flush to it.
					className="sticky top-6 flex w-48 shrink-0 flex-col gap-0.5"
				>
					{sections.map((section) => {
						const Icon = SECTION_ICONS[section];
						const current = section === active;
						return (
							<Button
								key={section}
								variant="ghost"
								aria-current={current ? "page" : undefined}
								onClick={() => setSelected(section)}
								className={`${sidebarRowClass(current)} ${section === "about" ? "mt-4" : ""}`}
							>
								<Icon
									weight={current ? "fill" : "regular"}
									className="size-4.5 shrink-0"
								/>
								<span className="truncate">{label(section)}</span>
							</Button>
						);
					})}
				</nav>
				<section aria-label={label(active)} className="min-w-0 max-w-2xl flex-1 pb-6">
					{active === "general" && (
						<GeneralPreferences onShowOnboarding={onShowOnboarding} />
					)}
					{active === "recording" && <RecordingPreferences />}
					{active === "shortcuts" && <ShortcutsPreferences />}
					{active === "permissions" && (
						<RecordingPermissionsSettings onReview={onShowOnboarding} />
					)}
					{active === "updates" && <UpdatesPreferences />}
					{active === "about" && <AboutPreferences />}
					{active === "developer" && <DeveloperPreferences />}
				</section>
			</div>
		</section>
	);
}
