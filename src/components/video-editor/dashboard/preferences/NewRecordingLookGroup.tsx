import { useState } from "react";
import { PreferenceGroup, PreferenceRow } from "@/components/ui/PreferenceLayout";
import { toast } from "@/components/ui/toast";
import { useScopedT } from "@/contexts/I18nContext";
import { DefaultLookSelect } from "../../controls/DefaultLookSelect";
import { saveDefaultLookId, useDefaultLookId } from "../../presets/defaultLook";
import { loadEditorPresets } from "../../presets/editorPreferences";

/** Preferences > Recording: the saved look new recordings open with in the editor. */
export function NewRecordingLookGroup() {
	const tSettings = useScopedT("settings");
	const [looks] = useState(loadEditorPresets);
	const defaultLookId = useDefaultLookId();
	const label = tSettings("preferences.recording.newRecordingLook", "Look");
	return (
		<PreferenceGroup title={tSettings("preferences.recording.inTheEditor", "In the editor")}>
			<PreferenceRow
				title={label}
				description={tSettings(
					"preferences.recording.newRecordingLookDescription",
					"New recordings open with this saved look. Save looks in the editor's Look tab.",
				)}
			>
				<DefaultLookSelect
					looks={looks}
					value={defaultLookId}
					onChange={(lookId) => {
						if (!saveDefaultLookId(lookId)) {
							toast.error(
								tSettings(
									"preferences.saveFailed",
									"Could not save this preference.",
								),
							);
						}
					}}
					ariaLabel={label}
					className="w-44"
				/>
			</PreferenceRow>
		</PreferenceGroup>
	);
}
