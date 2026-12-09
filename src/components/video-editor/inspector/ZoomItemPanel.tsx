import { Description } from "@heroui/react";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { CaretDown } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import { clampFocusToScale } from "@/lib/scene/camera/focusUtils";
import {
	formatZoomScaleLabel,
	MAX_ZOOM_SCALE,
	MIN_ZOOM_SCALE,
	nearestZoomDepth,
	resolveZoomScale,
	ZOOM_DEPTH_SCALES,
	ZOOM_DEPTHS,
	ZOOM_SCALE_STEP,
	type ZoomDepth,
	type ZoomFocus,
	type ZoomMode,
} from "@/lib/scene/model/zoom";
import { useEditingController } from "../controllers/editorControllers";
import {
	DeleteItemButton,
	HINT_CLASS,
	InspectorGroup,
	InspectorStack,
} from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { useEditorRefs, useEditorTimeline, useSceneGroup } from "../state/editorStore";
import { bindZoomScaleChange } from "../videoPlayback/overlayUtils";
import { getCameraMotionLabel, useMotionPreset } from "./CameraMotionPicker";
import { InspectorBreadcrumb } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import type { InspectorItemPanelProps } from "./inspectorItem";

/** What the chosen "where to look" mode does for this zoom. */
function modeDescription(
	tSettings: ReturnType<typeof useScopedT>,
	mode: ZoomMode,
	zoomClassicMode: boolean,
): string {
	if (mode === "manual") {
		return tSettings(
			"zoom.fixedSpotDescription",
			"Drag the target on the preview to pick the spot.",
		);
	}
	if (zoomClassicMode) {
		return tSettings(
			"zoom.followCursorClassicDescription",
			"Classic animation is on, so this zoom stays on its spot. Turn it off in the Zoom tab to follow the cursor.",
		);
	}
	return tSettings(
		"zoom.followCursorDescription",
		"Follows the cursor and holds the frame steady during small movements.",
	);
}

/** The selected zoom: how far it zooms and where it looks. */
export function ZoomItemPanel({ item, onBack }: InspectorItemPanelProps<"zoom">) {
	const tSettings = useScopedT("settings");
	const { zoomCommands } = useEditingController();
	const { activePresetId } = useMotionPreset();
	// Classic animation (Zoom tab > Fine-tune timing): zooms hold their spot and skip the motion setting.
	const zoomClassicMode = useSceneGroup("camera").value.classicMode;
	const { update } = useEditorTimeline();
	const { history } = useEditorRefs();
	const sliderBatchRef = useRef<(() => void) | null>(null);
	useEffect(
		() => () => {
			sliderBatchRef.current?.();
			sliderBatchRef.current = null;
		},
		[],
	);
	const scale = resolveZoomScale(item.region);
	const matchedDepth = ZOOM_DEPTHS.find((d) => Math.abs(ZOOM_DEPTH_SCALES[d] - scale) < 1e-3);
	const setAmount = useCallback(
		(depth: ZoomDepth, continuous?: number, focus?: ZoomFocus) => {
			update("zoomRegions", (regions) =>
				regions.map((region) =>
					region.id === item.id
						? {
								...region,
								depth,
								scale: continuous,
								source: "manual" as const,
								focus: clampFocusToScale(
									focus ?? region.focus,
									continuous ?? ZOOM_DEPTH_SCALES[depth],
								),
							}
						: region,
				),
			);
		},
		[item.id, update],
	);
	const handleScaleSliderChange = useCallback(
		(value: number) => {
			sliderBatchRef.current ??= history.beginBatch();
			setAmount(nearestZoomDepth(value), value);
		},
		[history, setAmount],
	);
	const handleScaleSliderChangeEnd = useCallback(
		(value: number) => {
			setAmount(nearestZoomDepth(value), value);
			sliderBatchRef.current?.();
			sliderBatchRef.current = null;
		},
		[setAmount],
	);
	useLayoutEffect(
		() =>
			bindZoomScaleChange(zoomCommands.handleZoomFocusChange, (id, scale, focus) => {
				if (id === item.id) setAmount(nearestZoomDepth(scale), scale, focus);
			}),
		[zoomCommands.handleZoomFocusChange, item.id, setAmount],
	);
	const mode = item.region.mode ?? "auto";
	// Classic animation replaces the zoom motion and ignores the cursor, so name it instead.
	const motionLabel = zoomClassicMode
		? tSettings("zoom.classic", "Classic animation")
		: getCameraMotionLabel(tSettings, activePresetId ?? "custom");
	return (
		<InspectorPanel
			tab="zoom-item"
			header={<InspectorBreadcrumb item={item} onBack={onBack} />}
			footer={
				<DeleteItemButton
					label={tSettings("zoom.deleteZoom", "Delete zoom")}
					onClick={() => zoomCommands.handleZoomDelete(item.id)}
				/>
			}
		>
			<InspectorStack>
				<InspectorGroup title={tSettings("zoom.amount", "Amount")}>
					<ChoiceGroup
						aria-label={tSettings("zoom.level", "Zoom level")}
						value={matchedDepth !== undefined ? String(matchedDepth) : ""}
						onValueChange={(value) => setAmount(Number(value) as ZoomDepth)}
						className="grid grid-cols-3 gap-2"
					>
						{ZOOM_DEPTHS.map((depth) => (
							<ChoiceItem key={depth} value={String(depth)} className="tabular-nums">
								{formatZoomScaleLabel(ZOOM_DEPTH_SCALES[depth])}
							</ChoiceItem>
						))}
					</ChoiceGroup>
					<SliderControl
						label={tSettings("zoom.scale", "Zoom scale")}
						value={scale}
						min={MIN_ZOOM_SCALE}
						max={MAX_ZOOM_SCALE}
						step={ZOOM_SCALE_STEP}
						formatValue={formatZoomScaleLabel}
						onChange={handleScaleSliderChange}
						onChangeEnd={handleScaleSliderChangeEnd}
					/>
					<Description className={HINT_CLASS}>
						{tSettings(
							"zoom.frameHint",
							"Drag the preview frame to move it. Drag a corner to resize it.",
						)}
					</Description>
				</InspectorGroup>

				<InspectorGroup title={tSettings("zoom.whereToLook", "Where to look")}>
					<div className="flex flex-col gap-2">
						<ChoiceGroup
							aria-label={tSettings("zoom.whereToLook", "Where to look")}
							variant="segmented"
							value={mode}
							onValueChange={(value) =>
								zoomCommands.handleZoomModeChange(value as ZoomMode)
							}
						>
							<ChoiceItem value="auto">
								<span className="min-w-0 truncate">
									{tSettings("zoom.followCursor", "Follow the cursor")}
								</span>
							</ChoiceItem>
							<ChoiceItem value="manual">
								<span className="min-w-0 truncate">
									{tSettings("zoom.fixedSpot", "Fixed spot")}
								</span>
							</ChoiceItem>
						</ChoiceGroup>
						<Description className={HINT_CLASS}>
							{modeDescription(tSettings, mode, zoomClassicMode)}
						</Description>
					</div>
				</InspectorGroup>

				<div className="flex items-center justify-between gap-3 rounded-xl bg-surface-secondary py-1.5 pl-3 pr-1.5">
					<span className={HINT_CLASS}>
						{tSettings("zoom.motionFollows", "Zoom motion follows the video's setting")}
					</span>
					<Button
						type="button"
						variant="ghost"
						size="xs"
						className="shrink-0 gap-1 font-medium"
						aria-label={tSettings(
							"zoom.changeMotion",
							"Change zoom motion ({{motion}})",
							{ motion: motionLabel },
						)}
						onClick={() => onBack("zoom")}
					>
						{motionLabel}
						<CaretDown className="size-3 -rotate-90 text-muted" aria-hidden="true" />
					</Button>
				</div>
			</InspectorStack>
		</InspectorPanel>
	);
}
