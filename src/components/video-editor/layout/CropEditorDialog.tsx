import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/contexts/I18nContext";
import { type CropRegion, DEFAULT_CROP_REGION } from "@/lib/scene/model/framing";
import { SliderControl } from "../controls/SliderControl";
import { CropControl } from "../crop/CropControl";
import { useDialogRequest } from "../state/dialogRequest";
import { useEditorAppearance, useEditorRefs } from "../state/editorStore";

type CropEdge = "top" | "bottom" | "left" | "right";

/**
 * Height the dialog keeps for everything but the frame (padding, title, edge sliders, buttons),
 * so the sliders and Done stay on screen in short windows.
 */
const FRAME_MAX_HEIGHT = "max(160px, calc(90vh - 300px))";

/** Insets of each edge in whole percent of the recording. */
function getCropInsets(crop: CropRegion): Record<CropEdge, number> {
	return {
		top: Math.round(crop.y * 100),
		left: Math.round(crop.x * 100),
		bottom: Math.round((1 - crop.y - crop.height) * 100),
		right: Math.round((1 - crop.x - crop.width) * 100),
	};
}

/** Moves one edge to `percent` from its side, keeping at least 5% of the recording. */
function setCropInset(crop: CropRegion, edge: CropEdge, percent: number): CropRegion {
	const v = percent / 100;
	let { x, y, width, height } = crop;
	if (edge === "top") {
		const nextY = Math.min(v, 1 - y - height + v);
		y = nextY;
		height = Math.max(0.05, height - (nextY - crop.y));
	}
	if (edge === "left") {
		const nextX = Math.min(v, 1 - x - width + v);
		x = nextX;
		width = Math.max(0.05, width - (nextX - crop.x));
	}
	if (edge === "bottom") height = Math.max(0.05, 1 - crop.y - v);
	if (edge === "right") width = Math.max(0.05, 1 - crop.x - v);
	return { x, y, width, height };
}

/**
 * The only place to crop the recording (opened from Look > Canvas > "Crop recording…"):
 * drag the edges on the frame, or set each edge exactly with its slider.
 */
export function CropEditorDialog() {
	const { t } = useI18n();
	const { cropEditor, videoPlaybackRef } = useEditorRefs();
	const { settings, setCropRegion } = useEditorAppearance();
	const cropRegion = settings.crop;
	const request = useDialogRequest(cropEditor);
	const open = request !== null;
	const videoElement = videoPlaybackRef.current?.video ?? null;
	const onDone = () => cropEditor.close();
	// Cancel restores the crop the editor opened with.
	const onCancel = () => {
		if (request) setCropRegion(request.args);
		cropEditor.close();
	};
	const insets = getCropInsets(cropRegion);
	const isCropped = Object.values(insets).some((inset) => inset > 0);
	const edges: Array<{ edge: CropEdge; label: string }> = [
		{ edge: "top", label: t("settings.crop.top", "Top") },
		{ edge: "bottom", label: t("settings.crop.bottom", "Bottom") },
		{ edge: "left", label: t("settings.crop.left", "Left") },
		{ edge: "right", label: t("settings.crop.right", "Right") },
	];
	return (
		<Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onCancel()}>
			<DialogContent className="max-h-[90vh] w-[90vw] max-w-5xl gap-5 overflow-auto">
				<DialogHeader className="gap-1 pe-8">
					<DialogTitle>{t("settings.crop.dialogTitle", "Crop recording")}</DialogTitle>
					<DialogDescription>{t("settings.crop.instruction")}</DialogDescription>
				</DialogHeader>
				<CropControl
					videoElement={videoElement}
					cropRegion={cropRegion}
					onCropChange={setCropRegion}
					maxHeight={FRAME_MAX_HEIGHT}
				/>
				<div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
					{edges.map(({ edge, label }) => (
						<SliderControl
							key={edge}
							label={label}
							value={insets[edge]}
							min={0}
							max={50}
							step={1}
							onChange={(value) =>
								setCropRegion((current) => setCropInset(current, edge, value))
							}
							formatValue={(value) => `${Math.round(value)}%`}
						/>
					))}
				</div>
				<DialogFooter>
					{/* Secondary actions sit on the left; the primary is rightmost. */}
					{isCropped ? (
						<Button
							variant="ghost"
							className="me-auto"
							onClick={() => setCropRegion({ ...DEFAULT_CROP_REGION })}
						>
							{t("settings.canvas.resetCrop", "Reset crop")}
						</Button>
					) : null}
					<Button onClick={onDone}>{t("common.actions.done")}</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
