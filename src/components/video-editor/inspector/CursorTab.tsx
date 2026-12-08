import { useI18n, useScopedT } from "@/contexts/I18nContext";
import type { CursorSettings } from "@/lib/scene/sceneSettings";
import {
	InspectorStack,
	ShowSwitchHeaderActions,
	switchedOffGroupClass,
} from "../controls/primitives";
import type { EditorPreferences } from "../presets/editorPreferences";
import { useEditorSession, useEffectiveShowCursor, useSceneGroup } from "../state/editorStore";
import { CursorClicksGroup } from "./CursorClicksGroup";
import { CursorMovementGroup } from "./CursorMovementGroup";
import { CursorStyleGroup } from "./CursorStyleGroup";
import { InspectorHeader } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import { useResetDefaults } from "./inspectorStore";
import { getInspectorTabLabel } from "./inspectorTabs";

/** The cursor settings the Cursor tab's Reset restores (besides "Show cursor"). */
function getCursorResetPatch(defaults: EditorPreferences): Partial<CursorSettings> {
	return {
		loop: defaults.loopCursor,
		style: defaults.cursorStyle,
		size: defaults.cursorSize,
		smoothing: defaults.cursorSmoothing,
		springStiffnessMultiplier: defaults.cursorSpringStiffnessMultiplier,
		springDampingMultiplier: defaults.cursorSpringDampingMultiplier,
		springMassMultiplier: defaults.cursorSpringMassMultiplier,
		motionBlur: defaults.cursorMotionBlur,
		clickEffect: defaults.cursorClickEffect,
		clickEffectColor: defaults.cursorClickEffectColor,
		clickEffectScale: defaults.cursorClickEffectScale,
		clickEffectOpacity: defaults.cursorClickEffectOpacity,
		clickEffectDurationMs: defaults.cursorClickEffectDurationMs,
		clickBounce: defaults.cursorClickBounce,
		clickBounceDuration: defaults.cursorClickBounceDuration,
		sway: defaults.cursorSway,
		pressShrink: defaults.cursorPressShrink,
		hideWhenIdle: defaults.cursorHideWhenIdle,
		hideWhenIdleDelayMs: defaults.cursorHideWhenIdleDelayMs,
		freezeAtEndSeconds: defaults.cursorFreezeAtEndSeconds,
	};
}

/** Cursor tab: whether the cursor shows, its style, click effects and movement. */
export function CursorTab() {
	const cursor = useSceneGroup("cursor");
	const initialEditorPreferences = useResetDefaults();
	// The recording session can hide the cursor until the user picks (see `useEffectiveShowCursor`).
	const showCursor = useEffectiveShowCursor();
	const { setSessionShowCursorOverride } = useEditorSession();
	const onShowCursorChange = (show: boolean) => {
		setSessionShowCursorOverride(null);
		cursor.onChange({ show });
	};
	const tSettings = useScopedT("settings");
	const { t } = useI18n();

	const resetCursorSection = () => {
		onShowCursorChange(initialEditorPreferences.showCursor);
		cursor.onChange(getCursorResetPatch(initialEditorPreferences));
	};

	const dimmed = switchedOffGroupClass(!showCursor);

	return (
		<InspectorPanel
			tab="cursor"
			header={
				<InspectorHeader
					title={getInspectorTabLabel(t, "cursor")}
					actions={
						<ShowSwitchHeaderActions
							resetLabel={t("common.actions.reset", "Reset")}
							onReset={resetCursorSection}
							showLabel={tSettings("inspector.showSwitch", "Show")}
							showAriaLabel={tSettings("cursor.show", "Show cursor")}
							checked={showCursor}
							onCheckedChange={onShowCursorChange}
						/>
					}
				/>
			}
		>
			<InspectorStack>
				<CursorStyleGroup cursor={cursor} className={dimmed} />
				<CursorClicksGroup cursor={cursor} className={dimmed} />
				<CursorMovementGroup cursor={cursor} className={dimmed} />
			</InspectorStack>
		</InspectorPanel>
	);
}
