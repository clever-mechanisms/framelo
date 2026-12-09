import { Kbd, Tooltip } from "@heroui/react";
import { useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { ArrowClockwise, MagicWand, MagnifyingGlassPlus, Plus } from "@/components/ui/icons";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { useShortcuts } from "@/contexts/ShortcutsContext";
import { DEFAULT_ZOOM_ENGINE } from "@/lib/scene/camera/zoomTimeline";
import type { CursorMotionPresetId } from "@/lib/scene/cursor/cursorMotionPresets";
import {
	type AutoZoomPreset,
	DEFAULT_ZOOM_MOTION_BLUR,
	formatZoomScaleLabel,
	resolveZoomScale,
} from "@/lib/scene/model/zoom";
import { formatBinding } from "@/lib/shortcuts";
import { useEditingController } from "../controllers/editorControllers";
import { FineTune } from "../controls/FineTune";
import {
	InspectorEmptyState,
	InspectorGroup,
	InspectorStack,
	LIST_ROW_CLASS,
	ResetButton,
} from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { ToggleRow } from "../controls/ToggleRow";
import {
	useEditorAppearance,
	useEditorRefs,
	useEditorTimeline,
	useSceneGroup,
} from "../state/editorStore";
import { type CameraMotionChoice, CameraMotionPicker, useMotionPreset } from "./CameraMotionPicker";
import { InspectorHeader } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import { formatInspectorSpan } from "./inspectorItem";
import { useResetDefaults } from "./inspectorStore";
import { getInspectorTabLabel } from "./inspectorTabs";

/**
 * 32px action buttons like every panel button (RULES.md "Controls"). The icon is a flex sibling
 * (HeroUI gives it a 4px block margin, so it is 24px tall) and the label has a 20px line, so with
 * 4px padding one line comes out at exactly 32px. A long locale (de:
 * "Zooms anhand des Cursors vorschlagen") wraps the label rather than cutting off the verb, and
 * the pair sits in equal grid rows so both buttons keep the same height.
 */
const ACTION_BUTTON_CLASS = "h-auto min-h-8 w-full min-w-0 whitespace-normal py-1";
const ACTION_LABEL_CLASS = "min-w-0 text-balance text-center leading-5";
const ACTION_ICON_CLASS = "size-4 shrink-0";

const formatSeconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

export interface ZoomTabProps {
	autoZoomPreset?: AutoZoomPreset;
	onAutoZoomPresetChange?: (preset: AutoZoomPreset) => void;
	onRegenerateAutoZooms?: (preset: AutoZoomPreset) => void;
	onRunEditorialAiZoom?: () => void;
	isRunningEditorialAiZoom?: boolean;
	editorialAiZoomDisabled?: boolean;
}

const presets = {
	subtle: ["Subtle", "Emphasize fewer moments with a gentle zoom."],
	balanced: ["Balanced", "Frame the main interactions at a moderate scale."],
	dynamic: ["Dynamic", "Follow more interactions with closer framing."],
} as const;

function AutoZoomControls(
	props: ZoomTabProps & {
		preset: AutoZoomPreset;
		onPickPreset: (preset: AutoZoomPreset) => void;
	},
) {
	const t = useScopedT("settings");
	const { update } = useEditorTimeline();
	const { timelineRef } = useEditorRefs();
	const { preset, onPickPreset } = props;
	const pick = (choice: string) => onPickPreset(choice as AutoZoomPreset);
	const regenerate = () => {
		if (props.onRegenerateAutoZooms) return props.onRegenerateAutoZooms(preset);
		// The timeline's imperative handle must see the retained spans before finding slots.
		flushSync(() =>
			update("zoomRegions", (regions) =>
				regions.filter(
					(region) =>
						region.source === "manual" ||
						(region.source === undefined && region.mode === "manual"),
				),
			),
		);
		timelineRef.current?.suggestZooms({ preset });
	};
	const label = t("zoom.autoPreset", "Auto-zoom preset");
	return (
		<InspectorGroup title={label}>
			<ChoiceGroup variant="segmented" aria-label={label} value={preset} onValueChange={pick}>
				{(Object.keys(presets) as AutoZoomPreset[]).map((id) => (
					<ChoiceItem key={id} value={id}>
						{t(`zoom.presets.${id}.label`, presets[id][0])}
					</ChoiceItem>
				))}
			</ChoiceGroup>
			<p className="text-xs text-muted">
				{t(`zoom.presets.${preset}.description`, presets[preset][1])}
			</p>
			<Button
				type="button"
				variant="secondary"
				size="sm"
				className={ACTION_BUTTON_CLASS}
				onClick={regenerate}
			>
				<ArrowClockwise className={ACTION_ICON_CLASS} aria-hidden="true" />
				{t("zoom.regenerate", "Regenerate auto zooms (replace)")}
			</Button>
			{props.onRunEditorialAiZoom && (
				<Button
					type="button"
					variant="secondary"
					size="sm"
					className={ACTION_BUTTON_CLASS}
					disabled={props.editorialAiZoomDisabled || props.isRunningEditorialAiZoom}
					onClick={props.onRunEditorialAiZoom}
				>
					{props.isRunningEditorialAiZoom
						? t("zoom.editorialAi.analyzing", "Analyzing recording…")
						: t("zoom.editorialAi.button", "Editorial AI zoom")}
				</Button>
			)}
		</InspectorGroup>
	);
}

/** Zoom tab: how zooms are added, how the camera moves between them, and the video's zooms. */
export function ZoomTab(props: ZoomTabProps = {}) {
	const { autoApplyFreshRecordingAutoZooms, setAutoApplyFreshRecordingAutoZooms } =
		useEditorAppearance();
	const camera = useSceneGroup("camera");
	// Zoom-in overlap, the between-zooms gap and duration, and the zoom curves are saved with the
	// project and passed to the renderers, but the zoom engine does not read them yet (it uses
	// fixed timings), so the tab offers no controls for them.
	const motionBlur = useSceneGroup("zoomMotionBlur");
	const { zoomRegions } = useEditorTimeline().edit;
	const { timelineRef } = useEditorRefs();
	const { handleSelectZoom } = useEditingController().zoomCommands;
	const initialEditorPreferences = useResetDefaults();
	const {
		connectZooms,
		zoomInDurationMs,
		zoomOutDurationMs,
		classicMode: zoomClassicMode,
		engine: zoomEngine,
	} = camera.value;
	const zoomMotionBlur = motionBlur.value.amount;
	const tSettings = useScopedT("settings");
	const { t } = useI18n();
	const { shortcuts } = useShortcuts();
	const addZoomLabel = t("timeline.tracks.addZoom", "Add zoom at playhead");
	const addZoomShortcut = formatBinding(shortcuts.addZoom);
	const suggestLabel = tSettings("zoom.suggest", "Suggest zooms from cursor");
	const { activePresetId, applyPreset } = useMotionPreset();
	const [localPreset, setLocalPreset] = useState<AutoZoomPreset>("balanced");
	const autoZoomPreset = props.autoZoomPreset ?? localPreset;
	const handlePickAutoZoomPreset = (next: AutoZoomPreset) => {
		setLocalPreset(next);
		props.onAutoZoomPresetChange?.(next);
	};
	// Picking "Custom" keeps the current values: remember which preset they matched at the
	// time, so the pick lasts until the values (and so the matching preset) change.
	const [customPickedOver, setCustomPickedOver] = useState<CursorMotionPresetId | null>();
	// Each "Custom" pick reopens the timing controls.
	const [timingRevealCount, setTimingRevealCount] = useState(0);
	const motionChoice: CameraMotionChoice =
		!activePresetId || customPickedOver === activePresetId ? "custom" : activePresetId;

	const handleMotionChange = (choice: CameraMotionChoice) => {
		if (choice === "custom") {
			setCustomPickedOver(activePresetId);
			setTimingRevealCount((count) => count + 1);
			return;
		}
		setCustomPickedOver(undefined);
		applyPreset(choice);
	};

	const resetZoomSection = () => {
		setCustomPickedOver(undefined);
		camera.onChange({
			springStiffnessMultiplier: initialEditorPreferences.cameraSpringStiffnessMultiplier,
			springDampingMultiplier: initialEditorPreferences.cameraSpringDampingMultiplier,
			springMassMultiplier: initialEditorPreferences.cameraSpringMassMultiplier,
			zoomInDurationMs: initialEditorPreferences.zoomInDurationMs,
			zoomOutDurationMs: initialEditorPreferences.zoomOutDurationMs,
			connectZooms: initialEditorPreferences.connectZooms,
			classicMode: false,
			engine: DEFAULT_ZOOM_ENGINE,
		});
		motionBlur.onChange({ amount: initialEditorPreferences.zoomMotionBlur });
	};

	const sortedZooms = [...zoomRegions].sort((a, b) => a.startMs - b.startMs);
	const listTitle = tSettings("zoom.listTitle", "Zooms in this video · {{count}}", {
		count: sortedZooms.length,
	});

	return (
		<InspectorPanel
			tab="zoom"
			header={
				<InspectorHeader
					title={getInspectorTabLabel(t, "zoom")}
					actions={
						<ResetButton
							label={t("common.actions.reset", "Reset")}
							onClick={resetZoomSection}
						/>
					}
				/>
			}
		>
			<InspectorStack>
				<InspectorGroup>
					<div className="grid auto-rows-fr gap-2">
						{/* The shortcut lives in the tooltip, not as a chip in the button. */}
						<Tooltip delay={400} closeDelay={0}>
							<Button
								type="button"
								variant="secondary"
								size="sm"
								className={ACTION_BUTTON_CLASS}
								aria-label={`${addZoomLabel} (${addZoomShortcut})`}
								onClick={() => timelineRef.current?.addZoom()}
							>
								<Plus className={ACTION_ICON_CLASS} aria-hidden="true" />
								<span className={ACTION_LABEL_CLASS}>{addZoomLabel}</span>
							</Button>
							<Tooltip.Content className="flex items-center gap-2 text-xs">
								<span>{addZoomLabel}</span>
								<Kbd>{addZoomShortcut}</Kbd>
							</Tooltip.Content>
						</Tooltip>
						<Button
							type="button"
							variant="secondary"
							size="sm"
							className={ACTION_BUTTON_CLASS}
							onClick={() =>
								timelineRef.current?.suggestZooms({ preset: autoZoomPreset })
							}
						>
							<MagicWand className={ACTION_ICON_CLASS} aria-hidden="true" />
							<span className={ACTION_LABEL_CLASS}>{suggestLabel}</span>
						</Button>
					</div>
					<ToggleRow
						label={tSettings(
							"zoom.autoApply",
							"Add zooms to new recordings automatically",
						)}
						description={tSettings(
							"zoom.autoApplyDescription",
							"When you open a new recording, zooms are added where you click or pause.",
						)}
						checked={autoApplyFreshRecordingAutoZooms}
						onCheckedChange={setAutoApplyFreshRecordingAutoZooms}
					/>
				</InspectorGroup>

				<AutoZoomControls
					{...props}
					preset={autoZoomPreset}
					onPickPreset={handlePickAutoZoomPreset}
				/>

				<InspectorGroup title={tSettings("zoom.cameraMotion", "Zoom motion")}>
					<CameraMotionPicker
						value={motionChoice}
						onChange={handleMotionChange}
						tSettings={tSettings}
					/>
					<ToggleRow
						label={tSettings("zoom.glide", "Glide between nearby zooms")}
						description={tSettings(
							"zoom.glideDescription",
							"Moves the frame toward the next focus and pulls back for longer moves.",
						)}
						checked={connectZooms}
						onCheckedChange={(enabled) => camera.onChange({ connectZooms: enabled })}
					/>
					<ToggleRow
						label={tSettings("zoom.motionBlur", "Motion blur")}
						description={tSettings(
							"zoom.motionBlurDescription",
							"Softens the picture during fast zoom moves.",
						)}
						checked={zoomMotionBlur > 0}
						onCheckedChange={(enabled) =>
							motionBlur.onChange({ amount: enabled ? DEFAULT_ZOOM_MOTION_BLUR : 0 })
						}
					/>
					<FineTune
						key={timingRevealCount}
						id="zoom.timing"
						defaultOpen={timingRevealCount > 0}
						label={tSettings("fineTune.zoomTiming", "Fine-tune timing")}
					>
						<SliderControl
							label={tSettings("zoom.zoomInDuration", "Zoom in duration")}
							value={zoomInDurationMs}
							min={100}
							max={3000}
							step={10}
							onChange={(value) => camera.onChange({ zoomInDurationMs: value })}
							formatValue={formatSeconds}
						/>
						<SliderControl
							label={tSettings("zoom.zoomOutDuration", "Zoom out duration")}
							value={zoomOutDurationMs}
							min={100}
							max={3000}
							step={10}
							onChange={(value) => camera.onChange({ zoomOutDurationMs: value })}
							formatValue={formatSeconds}
						/>
						<ToggleRow
							label={tSettings("zoom.classic", "Classic animation")}
							description={tSettings(
								"zoom.classicDescription",
								"Simple zoom curves on a fixed spot. Zooms stop following the cursor.",
							)}
							checked={zoomClassicMode}
							onCheckedChange={(enabled) => camera.onChange({ classicMode: enabled })}
						/>
						<ToggleRow
							label={tSettings("zoom.springCamera", "Spring camera")}
							description={tSettings(
								"zoom.springCameraDescription",
								"Scrubbing, playback and export show the exact same zoom. Turn off to use the older zoom animation.",
							)}
							checked={zoomEngine === "timeline"}
							onCheckedChange={(enabled) =>
								camera.onChange({ engine: enabled ? "timeline" : "legacy" })
							}
						/>
					</FineTune>
				</InspectorGroup>

				<InspectorGroup title={listTitle}>
					{sortedZooms.length === 0 ? (
						<InspectorEmptyState
							icon={MagnifyingGlassPlus}
							description={tSettings(
								"zoom.listEmpty",
								"No zooms yet. Add one on the timeline or suggest zooms from the cursor.",
							)}
						/>
					) : (
						<ul
							className="-my-1 flex flex-col"
							aria-label={tSettings("zoom.listLabel", "Zooms in this video")}
						>
							{sortedZooms.map((zoom, index) => {
								const name = t("settings.inspector.itemZoom", "Zoom {{index}}", {
									index: index + 1,
								});
								return (
									<li key={zoom.id}>
										<button
											type="button"
											data-zoom-list-item={zoom.id}
											onClick={() => handleSelectZoom(zoom.id)}
											className={LIST_ROW_CLASS}
										>
											<MagnifyingGlassPlus
												className="size-4 shrink-0 text-muted"
												aria-hidden="true"
											/>
											<span className="min-w-0 flex-1 truncate">{name}</span>
											<span className="shrink-0 text-xs tabular-nums text-muted">
												{formatZoomScaleLabel(resolveZoomScale(zoom))}
											</span>
											<span className="w-24 shrink-0 text-right text-xs tabular-nums text-muted">
												{formatInspectorSpan(zoom)}
											</span>
										</button>
									</li>
								);
							})}
						</ul>
					)}
				</InspectorGroup>
			</InspectorStack>
		</InspectorPanel>
	);
}
