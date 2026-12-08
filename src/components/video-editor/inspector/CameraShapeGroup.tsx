import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { useScopedT } from "@/contexts/I18nContext";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type { WebcamOverlaySettings } from "@/lib/scene/model/webcam";
import {
	DEFAULT_WEBCAM_ROUNDNESS,
	DEFAULT_WEBCAM_SHADOW,
	DEFAULT_WEBCAM_SIZE,
} from "@/lib/scene/model/webcam";
import { cn } from "@/lib/utils";
import { FineTune } from "../controls/FineTune";
import { InspectorGroup } from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { CameraCropField } from "./CameraCropField";
import {
	getWebcamShape,
	scaleWebcamSize,
	WEBCAM_SHAPE_ROUNDNESS,
	type WebcamShape,
} from "./cameraShape";

const WEBCAM_SHAPES: Array<{ shape: WebcamShape; label: string; preview: string }> = [
	{ shape: "circle", label: "Circle", preview: "rounded-full" },
	{ shape: "rounded", label: "Rounded", preview: "rounded-sm" },
	{ shape: "square", label: "Square", preview: "rounded-none" },
];

const percent = (v: number) => `${Math.round(v)}%`;

type CameraShapeGroupProps = {
	className: string;
	webcam?: WebcamOverlaySettings;
	webcamPreviewSrc: string | null;
	clipRegions: ClipRegion[];
	webcamPreviewPlaying: boolean;
	updateWebcam: (patch: Partial<WebcamOverlaySettings>) => void;
};

/** Shape, size and shadow, with roundness, exact size and crop under Fine-tune. */
export function CameraShapeGroup({
	className,
	webcam,
	webcamPreviewSrc,
	clipRegions,
	webcamPreviewPlaying,
	updateWebcam,
}: CameraShapeGroupProps) {
	const tSettings = useScopedT("settings");
	const webcamWidth = webcam?.width ?? webcam?.size ?? DEFAULT_WEBCAM_SIZE;
	const webcamHeight = webcam?.height ?? webcam?.size ?? DEFAULT_WEBCAM_SIZE;
	const webcamRoundness = webcam?.roundness ?? DEFAULT_WEBCAM_ROUNDNESS;

	return (
		<InspectorGroup
			className={className}
			title={tSettings("sections.shapeAndSize", "Shape and size")}
		>
			<ChoiceGroup
				aria-label={tSettings("camera.shape", "Shape")}
				value={getWebcamShape(webcamRoundness)}
				onValueChange={(value) =>
					updateWebcam({
						roundness: WEBCAM_SHAPE_ROUNDNESS[value as WebcamShape],
					})
				}
				className="grid grid-cols-3 gap-2"
			>
				{WEBCAM_SHAPES.map((option) => {
					const label = tSettings(`camera.shapes.${option.shape}`, option.label);
					return (
						<ChoiceItem
							key={option.shape}
							value={option.shape}
							textValue={label}
							// Shape above its name, so long names ("Скруглённая", "Arredondado") fit.
							className="h-auto min-w-0 flex-col gap-1 px-1 py-1.5 text-xs leading-tight"
						>
							<span
								aria-hidden="true"
								className={cn(
									"size-3 shrink-0 border-[1.5px] border-current",
									option.preview,
								)}
							/>
							<span className="max-w-full truncate">{label}</span>
						</ChoiceItem>
					);
				})}
			</ChoiceGroup>
			<SliderControl
				label={tSettings("camera.size", "Size")}
				value={webcamWidth}
				min={10}
				max={100}
				step={1}
				onChange={(v) => updateWebcam(scaleWebcamSize(webcamWidth, webcamHeight, v))}
				formatValue={percent}
			/>
			<SliderControl
				label={tSettings("camera.shadow", "Shadow")}
				value={webcam?.shadow ?? DEFAULT_WEBCAM_SHADOW}
				min={0}
				max={1}
				step={0.01}
				onChange={(v) => updateWebcam({ shadow: v })}
				formatValue={(v) => `${Math.round(v * 100)}%`}
			/>
			<FineTune
				id="camera.shape"
				label={tSettings("fineTune.cameraSize", "Crop and custom size")}
			>
				<SliderControl
					label={tSettings("camera.roundness", "Roundness")}
					value={webcamRoundness}
					min={0}
					max={100}
					step={1}
					onChange={(v) => updateWebcam({ roundness: v })}
					formatValue={percent}
				/>
				<SliderControl
					label={tSettings("camera.width", "Width")}
					value={webcamWidth}
					min={10}
					max={100}
					step={1}
					onChange={(v) => updateWebcam({ width: v, size: v })}
					formatValue={percent}
				/>
				<SliderControl
					label={tSettings("camera.height", "Height")}
					value={webcamHeight}
					min={10}
					max={100}
					step={1}
					onChange={(v) => updateWebcam({ height: v })}
					formatValue={percent}
				/>
				<CameraCropField
					webcam={webcam}
					webcamWidth={webcamWidth}
					webcamHeight={webcamHeight}
					webcamPreviewSrc={webcamPreviewSrc}
					clipRegions={clipRegions}
					webcamPreviewPlaying={webcamPreviewPlaying}
					updateWebcam={updateWebcam}
				/>
			</FineTune>
		</InspectorGroup>
	);
}
