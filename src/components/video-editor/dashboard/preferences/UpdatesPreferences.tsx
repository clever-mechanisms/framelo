import { useEffect, useState } from "react";
import { PreferenceGroup, PreferencePage, PreferenceRow } from "@/components/ui/PreferenceLayout";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { useScopedT } from "@/contexts/I18nContext";

function ExperimentalUpdatesPreference() {
	const tSettings = useScopedT("settings");
	const [enabled, setEnabled] = useState(false);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		let cancelled = false;
		void window.electronAPI
			.getExperimentalUpdatesEnabled()
			.then((value) => {
				if (!cancelled) setEnabled(value);
			})
			.catch((error) => {
				console.error("Failed to load experimental updates preference:", error);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const update = async (next: boolean) => {
		const previousValue = enabled;
		setEnabled(next);
		setSaving(true);
		try {
			const result = await window.electronAPI.setExperimentalUpdatesEnabled(next);
			setEnabled(result.enabled);
			if (!result.success) {
				toast.error(
					result.error ||
						tSettings("updates.saveFailed", "Failed to change the update channel."),
				);
			}
		} catch (error) {
			setEnabled(previousValue);
			toast.error(
				`${tSettings("updates.saveFailed", "Failed to change the update channel.")} ${String(error)}`,
			);
		} finally {
			setSaving(false);
		}
	};

	const label = tSettings("updates.experimental", "Experimental updates");
	return (
		<PreferenceRow
			title={label}
			description={tSettings(
				"updates.experimentalDescription",
				"Get new versions of Framelo before they're widely available. They may be less stable.",
			)}
		>
			<Switch
				checked={enabled}
				disabled={saving}
				onCheckedChange={(next) => void update(next)}
				aria-label={label}
			/>
		</PreferenceRow>
	);
}

/** Preferences > Updates: the experimental update channel. */
export function UpdatesPreferences() {
	const tSettings = useScopedT("settings");
	return (
		<PreferencePage title={tSettings("preferences.sections.updates", "Updates")}>
			<PreferenceGroup>
				<ExperimentalUpdatesPreference />
			</PreferenceGroup>
		</PreferencePage>
	);
}
