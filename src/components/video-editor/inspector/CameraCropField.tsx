import { Label } from "@heroui/react";
import { Crop } from "@/components/ui/icons";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import type { ClipRegion } from "@/lib/scene/model/clips";
import { DEFAULT_CROP_REGION } from "@/lib/scene/model/framing";
import type { WebcamOverlaySettings } from "@/lib/scene/model/webcam";
import {
	getCropMatchedWebcamHeightPercent,
	normalizeWebcamCropRegion,
} from "@/lib/scene/webcam/webcamOverlay";
import { InspectorEmptyState, ResetButton } from "../controls/primitives";
import { PlayheadWebcamCropControl } from "../videoPlayback/playheadBound";

type CameraCropFieldProps = {
	webcam?: WebcamOverlaySettings;
	webcamWidth: number;
	webcamHeight: number;
	webcamPreviewSrc: string | null;
	clipRegions: ClipRegion[];
	webcamPreviewPlaying: boolean;
	updateWebcam: (patch: Partial<WebcamOverlaySettings>) => void;
};

/** Crop the camera footage on a live frame; the overlay height follows the crop's proportions. */
export function CameraCropField({
	webcam,
	webcamWidth,
	webcamHeight,
	webcamPreviewSrc,
	clipRegions,
	webcamPreviewPlaying,
	updateWebcam,
}: CameraCropFieldProps) {
	const tSettings = useScopedT("settings");
	const { t } = useI18n();
	const hasFootage = Boolean(webcam?.sourcePath);

	return (
		<div className="flex flex-col gap-2">
			<div className="flex min-h-7 items-center justify-between gap-2">
				<Label className="text-xs font-medium">{tSettings("camera.crop", "Crop")}</Label>
				{/* Nothing to reset until there is footage to crop. */}
				{hasFootage ? (
					<ResetButton
						label={t("common.actions.reset", "Reset")}
						ariaLabel={tSettings("canvas.resetCrop", "Reset crop")}
						onClick={() => updateWebcam({ cropRegion: DEFAULT_CROP_REGION })}
					/>
				) : null}
			</div>
			{hasFootage ? (
				<div className="mx-auto w-full max-w-56">
					<PlayheadWebcamCropControl
						cropRegion={normalizeWebcamCropRegion(webcam?.cropRegion)}
						mirrored={webcam?.mirror ?? true}
						previewSrc={webcamPreviewSrc}
						clipRegions={clipRegions}
						previewPlaying={webcamPreviewPlaying}
						previewTimeOffsetMs={webcam?.timeOffsetMs}
						onCropChange={(cropRegion, previewFrame) =>
							updateWebcam({
								cropRegion,
								height: previewFrame
									? getCropMatchedWebcamHeightPercent(
											webcamWidth,
											webcamHeight,
											previewFrame.width,
											previewFrame.height,
											cropRegion,
										)
									: webcamHeight,
							})
						}
					/>
				</div>
			) : (
				// Nothing to crop yet: the tab's empty-state card instead of an empty frame with handles.
				<div data-webcam-crop-empty>
					<InspectorEmptyState
						icon={Crop}
						description={tSettings(
							"camera.cropNoFootage",
							"Add a camera recording to crop it.",
						)}
					/>
				</div>
			)}
		</div>
	);
}
