import { useScopedT } from "@/contexts/I18nContext";

/** "Show in Finder", translated. */
export function useRevealLabel(): string {
	const tSettings = useScopedT("settings");
	return tSettings("preferences.folder.showInFinder", "Show in Finder");
}
