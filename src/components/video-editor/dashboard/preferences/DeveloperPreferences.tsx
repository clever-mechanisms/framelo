import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { PreferenceGroup, PreferencePage, PreferenceRow } from "@/components/ui/PreferenceLayout";
import { toast } from "@/components/ui/toast";
import { useScopedT } from "@/contexts/I18nContext";
import { SliderControl } from "../../controls/SliderControl";
import { useEditorRefs, useEditorSession, useSceneGroup } from "../../state/editorStore";

/** Native capture warning tester and camera spring tuning, over the open editor's state. */
function DevPreferences({ leadingRow }: { leadingRow: ReactNode }) {
	const { sessionNativeCaptureUnavailable } = useEditorSession();
	const { nativeCaptureNotice } = useEditorRefs();
	const camera = useSceneGroup("camera");
	const {
		springStiffnessMultiplier: cameraSpringStiffnessMultiplier,
		springDampingMultiplier: cameraSpringDampingMultiplier,
		springMassMultiplier: cameraSpringMassMultiplier,
	} = camera.value;
	const tSettings = useScopedT("settings");
	const springSlider = (label: string, value: number, onChange: (value: number) => void) => (
		<div className="flex min-h-14 flex-col justify-center px-4 py-3">
			<SliderControl
				label={label}
				value={value}
				min={0.25}
				max={3}
				step={0.01}
				onChange={onChange}
				formatValue={(next) => `${next.toFixed(2)}×`}
			/>
		</div>
	);
	return (
		<>
			<PreferenceGroup>
				{leadingRow}
				<PreferenceRow
					title={tSettings(
						"effects.nativeCaptureWarningTester",
						"Native capture warning",
					)}
					description={
						sessionNativeCaptureUnavailable
							? tSettings(
									"effects.nativeCaptureWarningTesterUnavailable",
									"This project is currently marked as native capture unavailable.",
								)
							: tSettings(
									"effects.nativeCaptureWarningTesterAvailable",
									"This project is not marked as unsupported, but you can still open the modal for UI testing.",
								)
					}
				>
					<Button
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => nativeCaptureNotice.open(undefined)}
					>
						{tSettings("effects.openNativeCaptureWarning", "Open warning")}
					</Button>
				</PreferenceRow>
			</PreferenceGroup>
			<PreferenceGroup
				title={tSettings("effects.cameraDebugTuning", "Camera debug tuning")}
				footer={tSettings(
					"effects.cameraDebugTuningHint",
					"Development-only spring tuning controls for camera motion.",
				)}
			>
				{springSlider(
					tSettings("effects.cameraSpringStiffnessMultiplier", "Camera stiffness"),
					cameraSpringStiffnessMultiplier,
					(value) => camera.onChange({ springStiffnessMultiplier: value }),
				)}
				{springSlider(
					tSettings("effects.cameraSpringDampingMultiplier", "Camera damping"),
					cameraSpringDampingMultiplier,
					(value) => camera.onChange({ springDampingMultiplier: value }),
				)}
				{springSlider(
					tSettings("effects.cameraSpringMassMultiplier", "Camera mass"),
					cameraSpringMassMultiplier,
					(value) => camera.onChange({ springMassMultiplier: value }),
				)}
			</PreferenceGroup>
		</>
	);
}

/** Preferences > Developer. The section is listed only in development builds. */
export function DeveloperPreferences() {
	const tSettings = useScopedT("settings");
	const [busy, setBusy] = useState(false);
	return (
		<PreferencePage
			title={tSettings("preferences.sections.developer", "Developer")}
			description={tSettings(
				"effects.devSectionHint",
				"Temporary testing controls for native capture and motion tuning.",
			)}
		>
			<DevPreferences
				leadingRow={
					<PreferenceRow
						title={tSettings(
							"preferences.developer.previewUpdate",
							"Preview update UI",
						)}
					>
						<Button
							variant="secondary"
							size="sm"
							disabled={busy}
							onClick={() => {
								setBusy(true);
								void window.electronAPI
									.previewUpdateToast()
									.catch((error) => toast.error(String(error)))
									.finally(() => setBusy(false));
							}}
						>
							{tSettings("preferences.developer.preview", "Preview")}
						</Button>
					</PreferenceRow>
				}
			/>
		</PreferencePage>
	);
}
