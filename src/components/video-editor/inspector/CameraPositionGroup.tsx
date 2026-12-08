import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { useScopedT } from "@/contexts/I18nContext";
import type { WebcamOverlaySettings, WebcamPositionPreset } from "@/lib/scene/model/webcam";
import {
	DEFAULT_WEBCAM_MARGIN,
	DEFAULT_WEBCAM_POSITION_PRESET,
	DEFAULT_WEBCAM_POSITION_X,
	DEFAULT_WEBCAM_POSITION_Y,
	DEFAULT_WEBCAM_REACT_TO_ZOOM,
} from "@/lib/scene/model/webcam";
import { getWebcamPositionForPreset, resolveWebcamCorner } from "@/lib/scene/webcam/webcamOverlay";
import { cn } from "@/lib/utils";
import { FineTune } from "../controls/FineTune";
import { InspectorGroup } from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { ToggleRow } from "../controls/ToggleRow";

/** The 3×3 corner picker, in reading order; `align` places the dot inside its cell. */
const WEBCAM_POSITION_PRESETS: Array<{
	preset: Exclude<WebcamPositionPreset, "custom">;
	labelKey: string;
	label: string;
	align: string;
}> = [
	{
		preset: "top-left",
		labelKey: "topLeft",
		label: "Top left",
		align: "items-start justify-start",
	},
	{ preset: "top-center", labelKey: "top", label: "Top", align: "items-start justify-center" },
	{
		preset: "top-right",
		labelKey: "topRight",
		label: "Top right",
		align: "items-start justify-end",
	},
	{ preset: "center-left", labelKey: "left", label: "Left", align: "items-center justify-start" },
	{ preset: "center", labelKey: "center", label: "Center", align: "items-center justify-center" },
	{
		preset: "center-right",
		labelKey: "right",
		label: "Right",
		align: "items-center justify-end",
	},
	{
		preset: "bottom-left",
		labelKey: "bottomLeft",
		label: "Bottom left",
		align: "items-end justify-start",
	},
	{
		preset: "bottom-center",
		labelKey: "bottom",
		label: "Bottom",
		align: "items-end justify-center",
	},
	{
		preset: "bottom-right",
		labelKey: "bottomRight",
		label: "Bottom right",
		align: "items-end justify-end",
	},
];

const percent = (v: number) => `${Math.round(v)}%`;

type CameraPositionGroupProps = {
	className: string;
	webcam?: WebcamOverlaySettings;
	updateWebcam: (patch: Partial<WebcamOverlaySettings>) => void;
};

/** Where the camera sits: corner picker, margin, mirror and zoom shrink, or a custom position. */
export function CameraPositionGroup({ className, webcam, updateWebcam }: CameraPositionGroupProps) {
	const tSettings = useScopedT("settings");
	const webcamPositionPreset = webcam?.positionPreset ?? DEFAULT_WEBCAM_POSITION_PRESET;
	const webcamPositionX = webcam?.positionX ?? DEFAULT_WEBCAM_POSITION_X;
	const webcamPositionY = webcam?.positionY ?? DEFAULT_WEBCAM_POSITION_Y;

	const applyWebcamPositionPreset = (preset: WebcamPositionPreset) => {
		if (!webcam) return;
		if (preset === "custom") {
			updateWebcam({ positionPreset: "custom" });
			return;
		}
		const position = getWebcamPositionForPreset(preset);
		updateWebcam({
			positionPreset: preset,
			positionX: position.x,
			positionY: position.y,
			corner: resolveWebcamCorner(preset, webcam.corner),
		});
	};

	return (
		<InspectorGroup className={className} title={tSettings("camera.position", "Position")}>
			<div className="flex items-start gap-4">
				<ChoiceGroup
					aria-label={tSettings("camera.corner", "Camera corner")}
					value={webcamPositionPreset}
					onValueChange={(value) =>
						applyWebcamPositionPreset(value as WebcamPositionPreset)
					}
					className="grid aspect-video w-34 shrink-0 grid-cols-3 grid-rows-3 gap-0.5 rounded-lg bg-surface-secondary p-0.5 ring-1 ring-inset ring-separator"
				>
					{WEBCAM_POSITION_PRESETS.map((option) => {
						const label = tSettings(
							`camera.positions.${option.labelKey}`,
							option.label,
						);
						return (
							<ChoiceItem
								key={option.preset}
								value={option.preset}
								textValue={label}
								aria-label={label}
								title={label}
								className="group !min-h-0 h-full min-w-0 rounded-md bg-transparent p-0 hover:bg-default/60 data-[selected=true]:bg-accent-soft"
							>
								<span
									aria-hidden="true"
									className={cn("flex size-full p-1", option.align)}
								>
									<span className="h-2 w-3 rounded-xs bg-current opacity-30 transition-opacity duration-150 group-hover:opacity-60 group-data-[selected=true]:opacity-100" />
								</span>
							</ChoiceItem>
						);
					})}
				</ChoiceGroup>
				<div className="min-w-0 flex-1">
					<SliderControl
						label={tSettings("camera.margin", "Margin")}
						value={webcam?.margin ?? DEFAULT_WEBCAM_MARGIN}
						min={0}
						max={96}
						step={1}
						onChange={(v) => updateWebcam({ margin: v })}
						formatValue={(v) => `${Math.round(v)}px`}
					/>
				</div>
			</div>
			<ToggleRow
				label={tSettings("camera.mirror", "Mirror")}
				checked={webcam?.mirror ?? true}
				onCheckedChange={(mirror) => updateWebcam({ mirror })}
			/>
			<ToggleRow
				label={tSettings("camera.shrinkWhileZoomed", "Shrink while zoomed in")}
				checked={webcam?.reactToZoom ?? DEFAULT_WEBCAM_REACT_TO_ZOOM}
				onCheckedChange={(reactToZoom) => updateWebcam({ reactToZoom })}
			/>
			<FineTune
				id="camera.position"
				label={tSettings("fineTune.cameraPosition", "Fine-tune position")}
			>
				<ToggleRow
					label={tSettings("camera.customPosition", "Custom position")}
					checked={webcamPositionPreset === "custom"}
					onCheckedChange={(checked) =>
						applyWebcamPositionPreset(
							checked ? "custom" : DEFAULT_WEBCAM_POSITION_PRESET,
						)
					}
				/>
				{webcamPositionPreset === "custom" ? (
					<>
						<SliderControl
							label={tSettings("camera.horizontal", "Horizontal")}
							value={webcamPositionX * 100}
							min={0}
							max={100}
							step={1}
							onChange={(v) =>
								updateWebcam({
									positionPreset: "custom",
									positionX: v / 100,
								})
							}
							formatValue={percent}
						/>
						<SliderControl
							label={tSettings("camera.vertical", "Vertical")}
							value={webcamPositionY * 100}
							min={0}
							max={100}
							step={1}
							onChange={(v) =>
								updateWebcam({
									positionPreset: "custom",
									positionY: v / 100,
								})
							}
							formatValue={percent}
						/>
					</>
				) : null}
			</FineTune>
		</InspectorGroup>
	);
}
