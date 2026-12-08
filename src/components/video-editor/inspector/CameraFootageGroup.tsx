import { Button } from "@/components/ui/button";
import { Trash, UploadSimple, VideoCamera } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import type { WebcamOverlaySettings } from "@/lib/scene/model/webcam";
import { InspectorEmptyState, InspectorGroup } from "../controls/primitives";

type CameraFootageGroupProps = {
	webcam?: WebcamOverlaySettings;
	onUploadWebcam?: () => void;
	onClearWebcam?: () => void;
};

/** The linked camera recording: its name, whether it shows, and add/replace/remove. */
export function CameraFootageGroup({
	webcam,
	onUploadWebcam,
	onClearWebcam,
}: CameraFootageGroupProps) {
	const tSettings = useScopedT("settings");
	const sourcePath = webcam?.sourcePath;
	const webcamFileName = sourcePath?.split("/").pop() ?? null;
	let footageDescription: string;
	if (sourcePath) {
		footageDescription = webcam?.enabled
			? tSettings("camera.footageShown", "Shown in this video")
			: tSettings("camera.footageHidden", "Linked, but hidden");
	} else {
		footageDescription = tSettings(
			"camera.noFootageDescription",
			"Add a camera recording to show it over the video.",
		);
	}

	return (
		<InspectorGroup title={tSettings("camera.footage", "Footage")}>
			<InspectorEmptyState
				icon={VideoCamera}
				active={Boolean(sourcePath)}
				title={webcamFileName ?? tSettings("camera.noFootageTitle", "No camera footage")}
				titleTooltip={webcamFileName ?? undefined}
				description={footageDescription}
			/>
			<div className="-mt-1 grid grid-cols-1 gap-2">
				<Button
					type="button"
					variant="secondary"
					size="sm"
					onClick={onUploadWebcam}
					className="w-full min-w-0"
				>
					<UploadSimple className="size-4 shrink-0" />
					<span className="min-w-0 truncate">
						{sourcePath
							? tSettings("effects.replaceWebcamFootage")
							: tSettings("effects.uploadWebcamFootage")}
					</span>
				</Button>
				{sourcePath ? (
					<Button
						type="button"
						variant="ghost"
						size="sm"
						onClick={onClearWebcam}
						className="w-full min-w-0 text-danger hover:bg-danger-soft"
					>
						<Trash className="size-4 shrink-0" />
						<span className="min-w-0 truncate">
							{tSettings("effects.removeWebcamFootage")}
						</span>
					</Button>
				) : null}
			</div>
		</InspectorGroup>
	);
}
