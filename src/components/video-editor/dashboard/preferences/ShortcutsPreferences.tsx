import { Button } from "@/components/ui/button";
import { PreferenceGroup, PreferencePage, PreferenceRow } from "@/components/ui/PreferenceLayout";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { useShortcuts } from "@/contexts/ShortcutsContext";
import {
	FIXED_SHORTCUTS,
	type FixedShortcut,
	SHORTCUT_ACTIONS,
	type ShortcutAction,
} from "@/lib/shortcuts";
import {
	useFixedShortcutText,
	useFormatBinding,
	useShortcutLabel,
} from "../../controls/ShortcutsConfigDialog";
import { GlobalHotkeysGroup } from "./GlobalHotkeysGroup";
import { ShortcutRow } from "./ShortcutRow";

/** A fixed shortcut with a configurable action's id adds keys to that action's row. */
const extendsAction = (shortcut: FixedShortcut) =>
	(SHORTCUT_ACTIONS as readonly string[]).includes(shortcut.id);

/** Read-only overview of every shortcut, with the editor's configurable ones behind Customize. */
export function ShortcutsPreferences() {
	const { t } = useI18n();
	const tSettings = useScopedT("settings");
	const shortcutLabel = useShortcutLabel();
	const { shortcuts, openConfig } = useShortcuts();
	const fixedShortcut = useFixedShortcutText();
	const formatBinding = useFormatBinding();
	// Extra keys for a configurable action share its row, e.g. Del / ⌫ for Delete selected.
	const extraKeys = (action: ShortcutAction) =>
		FIXED_SHORTCUTS.filter((shortcut) => shortcut.id === action).map(fixedShortcut.keys);
	const fixedRows = (scope: FixedShortcut["scope"]) =>
		FIXED_SHORTCUTS.filter(
			(shortcut) => shortcut.scope === scope && !extendsAction(shortcut),
		).map((shortcut) => (
			<ShortcutRow
				key={shortcut.id}
				label={fixedShortcut.label(shortcut)}
				keys={fixedShortcut.keys(shortcut)}
			/>
		));
	const binding = (key: string, shift = false) => formatBinding({ key, ctrl: true, shift });

	return (
		<PreferencePage
			title={tSettings("preferences.sections.shortcuts", "Keyboard shortcuts")}
			description={tSettings(
				"preferences.shortcuts.description",
				"Shortcuts work in the editor when you're not typing in a text field.",
			)}
		>
			<PreferenceGroup>
				<PreferenceRow
					title={tSettings("preferences.shortcuts.customizeTitle", "Editor shortcuts")}
					description={tSettings(
						"preferences.shortcuts.customizeDescription",
						"Choose your own keys for adding zooms, splitting, playback and more.",
					)}
				>
					<Button variant="secondary" size="sm" onClick={openConfig}>
						{tSettings("preferences.shortcuts.customize", "Customize…")}
					</Button>
				</PreferenceRow>
			</PreferenceGroup>
			<GlobalHotkeysGroup />
			<PreferenceGroup title={tSettings("preferences.shortcuts.editor", "Editor")}>
				{SHORTCUT_ACTIONS.map((action) => (
					<ShortcutRow
						key={action}
						label={shortcutLabel(action)}
						keys={[formatBinding(shortcuts[action]), ...extraKeys(action)]}
					/>
				))}
				<ShortcutRow label={t("common.actions.undo", "Undo")} keys={binding("z")} />
				<ShortcutRow label={t("common.actions.redo", "Redo")} keys={binding("z", true)} />
				{fixedRows("editor")}
			</PreferenceGroup>
			<PreferenceGroup title={tSettings("preferences.shortcuts.app", "App")}>
				{fixedRows("app")}
				<ShortcutRow
					label={tSettings("preferences.shortcuts.openProjects", "Open projects")}
					keys={binding("o")}
				/>
				<ShortcutRow
					label={tSettings("preferences.shortcuts.saveProject", "Save project")}
					keys={binding("s")}
				/>
				<ShortcutRow
					label={tSettings("preferences.shortcuts.saveProjectAs", "Save project as")}
					keys={binding("s", true)}
				/>
			</PreferenceGroup>
		</PreferencePage>
	);
}
