import { Description } from "@heroui/react";
import { Button } from "@/components/ui/button";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { CaretDown } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import type { ZoomDepth, ZoomMode } from "@/lib/scene/model/zoom";
import { useEditingController } from "../controllers/editorControllers";
import {
	DeleteItemButton,
	HINT_CLASS,
	InspectorGroup,
	InspectorStack,
} from "../controls/primitives";
import { useSceneGroup } from "../state/editorStore";
import { getCameraMotionLabel, useMotionPreset } from "./CameraMotionPicker";
import { InspectorBreadcrumb } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import type { InspectorItemPanelProps } from "./inspectorItem";

const ZOOM_DEPTH_OPTIONS: Array<{ depth: ZoomDepth; label: string }> = [
	{ depth: 1, label: "1.25×" },
	{ depth: 2, label: "1.5×" },
	{ depth: 3, label: "1.8×" },
	{ depth: 4, label: "2.2×" },
	{ depth: 5, label: "3.5×" },
	{ depth: 6, label: "5×" },
];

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
		"Re-centers when the cursor nears the edge of the zoomed view.",
	);
}

/** The selected zoom: how far it zooms and where it looks. */
export function ZoomItemPanel({ item, onBack }: InspectorItemPanelProps<"zoom">) {
	const tSettings = useScopedT("settings");
	const { zoomCommands } = useEditingController();
	const { activePresetId } = useMotionPreset();
	// Classic animation (Zoom tab > Fine-tune timing): zooms hold their spot and skip the motion setting.
	const zoomClassicMode = useSceneGroup("camera").value.classicMode;
	const { depth } = item.region;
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
						value={String(depth)}
						onValueChange={(value) =>
							zoomCommands.handleZoomDepthChange(Number(value) as ZoomDepth)
						}
						className="grid grid-cols-3 gap-2"
					>
						{ZOOM_DEPTH_OPTIONS.map((option) => (
							<ChoiceItem
								key={option.depth}
								value={String(option.depth)}
								className="tabular-nums"
							>
								{option.label}
							</ChoiceItem>
						))}
					</ChoiceGroup>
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
