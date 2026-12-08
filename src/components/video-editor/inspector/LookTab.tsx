import { Label } from "@heroui/react";
import { useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { ColorControl, ColorPalette } from "@/components/ui/color-picker";
import { Crop } from "@/components/ui/icons";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import { DEFAULT_DEVICE_FRAME } from "@/lib/scene/frame/deviceFrame";
import {
	DEFAULT_FRAME_BORDER,
	DEFAULT_FRAME_SHADOW,
	FRAME_BORDER_COLOR_OPTIONS,
	FRAME_BORDER_WIDTH_MAX,
	FRAME_BORDER_WIDTH_MIN,
	FRAME_SHADOW_DETAIL_MAX,
	type FrameBorderSettings,
	type FrameShadowDetail,
} from "@/lib/scene/frame/frameStyle";
import { isZeroPadding } from "@/lib/scene/frame/layoutUtils";
import type { CropRegion, Padding } from "@/lib/scene/model/framing";
import {
	ADVANCED_VERTICAL_PADDING_MAX,
	DEFAULT_CROP_REGION,
	DEFAULT_PADDING,
} from "@/lib/scene/model/framing";
import { ASPECT_RATIOS, type AspectRatio, isCustomAspectRatio } from "@/utils/aspectRatioUtils";
import { FineTune } from "../controls/FineTune";
import {
	FIELD_32_CLASS,
	FieldRow,
	HINT_CLASS,
	InspectorGroup,
	InspectorStack,
	ResetButton,
} from "../controls/primitives";
import { SliderControl } from "../controls/SliderControl";
import { ToggleRow } from "../controls/ToggleRow";
import { loadEditorPreferences } from "../presets/editorPreferences";
import { useEditorAppearance, useEditorRefs, useSceneGroup } from "../state/editorStore";
import { BackgroundSection, getResetWallpaper } from "./BackgroundSection";
import { ColorGradeSection } from "./ColorGradeSection";
import { DeviceFrameSection } from "./DeviceFrameSection";
import { InspectorHeader } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import { useResetDefaults } from "./inspectorStore";
import { getInspectorTabLabel } from "./inspectorTabs";
import { SavedLooks } from "./SavedLooks";

/** Whether the crop leaves out at least a whole percent of any edge. */
function isCropped(crop: CropRegion): boolean {
	const top = Math.round(crop.y * 100);
	const left = Math.round(crop.x * 100);
	const bottom = Math.round((1 - crop.y - crop.height) * 100);
	const right = Math.round((1 - crop.x - crop.width) * 100);
	return top > 0 || left > 0 || bottom > 0 || right > 0;
}

type TranslateSettings = ReturnType<typeof useScopedT>;

/** "16:9 · Widescreen", "Match recording", "Custom 21:9". */
function getAspectRatioOptionLabel(ratio: AspectRatio, tSettings: TranslateSettings) {
	switch (ratio) {
		case "native":
			return tSettings("canvas.ratios.native", "Match recording");
		case "16:9":
			return tSettings("canvas.ratios.widescreen", "16:9 · Widescreen");
		case "9:16":
			return tSettings("canvas.ratios.vertical", "9:16 · Vertical");
		case "1:1":
			return tSettings("canvas.ratios.square", "1:1 · Square");
		case "4:3":
			return tSettings("canvas.ratios.standard", "4:3 · Standard");
		case "4:5":
			return tSettings("canvas.ratios.portrait", "4:5 · Portrait");
		case "16:10":
			return tSettings("canvas.ratios.laptop", "16:10 · Laptop");
		case "10:16":
			return tSettings("canvas.ratios.laptopVertical", "10:16 · Laptop, vertical");
		default:
			return isCustomAspectRatio(ratio)
				? tSettings("canvas.ratios.custom", "Custom {{ratio}}", { ratio })
				: ratio;
	}
}

/** Look tab: saved looks, background, frame, color and canvas (aspect ratio, crop, transparency). */
export function LookTab() {
	// Background and the card the recording sits on.
	const frame = useSceneGroup("frame");
	// The source crop, as fractions of the recording.
	const cropGroup = useSceneGroup("crop");
	const { aspectRatio, setAspectRatio: onAspectRatioChange } = useEditorAppearance();
	const { cropEditor } = useEditorRefs();
	const initialEditorPreferences = useResetDefaults();
	const {
		shadowIntensity,
		shadow: frameShadow,
		border: frameBorder,
		borderRadius,
		padding,
	} = frame.value;
	const tSettings = useScopedT("settings");
	const { t } = useI18n();
	const removeBackgroundStateRef = useRef<{
		aspectRatio: AspectRatio;
		padding: Padding;
	} | null>(null);
	const borderColorLabelId = useId();
	const removeBackgroundEnabled = aspectRatio === "native" && isZeroPadding(padding);
	const paddingLinked = padding.linked !== false;

	const handleRemoveBackgroundToggle = (checked: boolean) => {
		if (checked) {
			removeBackgroundStateRef.current = { aspectRatio, padding };
			onAspectRatioChange("native");
			frame.onChange({
				padding: { top: 0, bottom: 0, left: 0, right: 0, linked: padding.linked },
			});
			return;
		}

		const previousState = removeBackgroundStateRef.current;
		if (previousState) {
			onAspectRatioChange(previousState.aspectRatio);
			frame.onChange({ padding: previousState.padding });
			removeBackgroundStateRef.current = null;
			return;
		}

		// Fallback if the project loaded in a "background removed" state already
		onAspectRatioChange(initialEditorPreferences.aspectRatio);
		frame.onChange({ padding: { ...DEFAULT_PADDING } });
	};

	const togglePaddingLink = () => {
		const nextLinked = !paddingLinked;
		if (nextLinked) {
			// Compute average for relinking to avoid sudden shifts
			const avg = Math.round(
				(padding.top + padding.bottom + padding.left + padding.right) / 4,
			);
			frame.onChange({
				padding: { top: avg, bottom: avg, left: avg, right: avg, linked: true },
			});
		} else {
			frame.onChange({ padding: { ...padding, linked: false } });
		}
	};

	const handlePaddingSideChange = (side: keyof Padding, value: number) => {
		if (paddingLinked) {
			frame.onChange({
				padding: {
					top: value,
					bottom: value,
					left: value,
					right: value,
					linked: true,
				},
			});
		} else {
			frame.onChange({ padding: { ...padding, [side]: value } });
		}
	};

	/** Background, frame and aspect ratio back to the editor defaults; the crop has its own reset. */
	const resetLook = () => {
		frame.onChange({
			backgroundBlur: initialEditorPreferences.backgroundBlur,
			wallpaper: getResetWallpaper(
				initialEditorPreferences.wallpaper,
				loadEditorPreferences().customWallpapers,
			),
			shadowIntensity: initialEditorPreferences.shadowIntensity,
			shadow: DEFAULT_FRAME_SHADOW,
			border: DEFAULT_FRAME_BORDER,
			deviceFrame: { ...DEFAULT_DEVICE_FRAME },
			borderRadius: initialEditorPreferences.borderRadius,
			padding: { ...initialEditorPreferences.padding },
		});
		onAspectRatioChange(initialEditorPreferences.aspectRatio);
		removeBackgroundStateRef.current = null;
	};

	const crop = cropGroup.value;
	const cropped = isCropped(crop);
	const cropSummary = cropped
		? tSettings("canvas.cropSummary", "{{width}}% × {{height}}% of the recording", {
				width: Math.round(crop.width * 100),
				height: Math.round(crop.height * 100),
			})
		: tSettings("canvas.cropNone", "Not cropped");

	const aspectRatioOptions: AspectRatio[] = [...ASPECT_RATIOS];
	if (!aspectRatioOptions.includes(aspectRatio)) aspectRatioOptions.push(aspectRatio);
	const aspectRatioLabel = tSettings("canvas.aspectRatio", "Aspect ratio");

	const shadowDetailSlider = (key: keyof FrameShadowDetail, label: string) => (
		<SliderControl
			label={label}
			value={frameShadow[key]}
			min={0}
			max={FRAME_SHADOW_DETAIL_MAX}
			step={0.05}
			onChange={(v) => frame.onChange({ shadow: { ...frameShadow, [key]: v } })}
			formatValue={(v) => `${Math.round(v * 100)}%`}
		/>
	);
	const updateBorder = (patch: Partial<FrameBorderSettings>) =>
		frame.onChange({ border: { ...frameBorder, ...patch } });

	const paddingSlider = (side: keyof Omit<Padding, "linked">, label: string, max: number) => (
		<SliderControl
			label={label}
			value={padding[side]}
			min={0}
			max={max}
			step={1}
			onChange={(v) => handlePaddingSideChange(side, v)}
			formatValue={(v) => `${v}%`}
		/>
	);

	return (
		<InspectorPanel
			tab="look"
			header={
				<InspectorHeader
					title={getInspectorTabLabel(t, "look")}
					actions={
						<ResetButton
							label={t("common.actions.reset", "Reset")}
							onClick={resetLook}
						/>
					}
				/>
			}
		>
			<InspectorStack>
				<SavedLooks />

				{/* Canvas comes first after the looks: the aspect ratio changes the shape of everything below. */}
				<InspectorGroup title={tSettings("sections.canvas", "Canvas")}>
					<FieldRow label={aspectRatioLabel}>
						<Select
							aria-label={aspectRatioLabel}
							value={aspectRatio}
							onValueChange={(value) => {
								if (value) onAspectRatioChange(value as AspectRatio);
							}}
							className="w-full"
						>
							<SelectTrigger className={`w-full ${FIELD_32_CLASS}`}>
								<SelectValue className="min-w-0 truncate" />
							</SelectTrigger>
							<SelectContent>
								{aspectRatioOptions.map((ratio) => (
									<SelectItem key={ratio} value={ratio}>
										{getAspectRatioOptionLabel(ratio, tSettings)}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</FieldRow>

					{/* The buttons move under the summary when both don't fit, so the crop is always readable. */}
					<div
						className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2"
						data-look-crop-row
					>
						<div className="flex min-w-0 flex-[1_1_5rem] flex-col gap-0.5">
							<Label className="text-xs font-medium">
								{tSettings("canvas.crop", "Crop")}
							</Label>
							<span className={HINT_CLASS}>{cropSummary}</span>
						</div>
						<div className="flex shrink-0 items-center gap-1">
							{cropped ? (
								<Button
									variant="ghost"
									size="xs"
									type="button"
									className="text-muted hover:text-foreground"
									aria-label={tSettings("canvas.resetCrop", "Reset crop")}
									onClick={() => cropGroup.onChange(DEFAULT_CROP_REGION)}
								>
									{t("common.actions.reset", "Reset")}
								</Button>
							) : null}
							<Button
								variant="secondary"
								size="sm"
								type="button"
								onClick={() => cropEditor.open({ ...crop })}
							>
								<Crop className="size-4" />
								{tSettings("canvas.cropRecording", "Crop recording…")}
							</Button>
						</div>
					</div>

					<ToggleRow
						label={tSettings("canvas.transparentBackground", "Transparent background")}
						description={tSettings(
							"canvas.transparentBackgroundHint",
							"Matches the canvas to the recording and removes padding, so no background shows.",
						)}
						checked={removeBackgroundEnabled}
						onCheckedChange={handleRemoveBackgroundToggle}
					/>
				</InspectorGroup>

				<BackgroundSection
					selected={frame.value.wallpaper}
					onWallpaperChange={(wallpaper) => frame.onChange({ wallpaper })}
					backgroundBlur={frame.value.backgroundBlur}
					onBackgroundBlurChange={(backgroundBlur) => frame.onChange({ backgroundBlur })}
				/>

				<InspectorGroup title={tSettings("sections.frame", "Frame")}>
					{paddingLinked ? paddingSlider("top", tSettings("effects.padding"), 100) : null}
					<SliderControl
						label={tSettings("effects.corners", "Corners")}
						value={borderRadius}
						min={0}
						max={50}
						step={0.1}
						onChange={(v) => frame.onChange({ borderRadius: v })}
						formatValue={(v) => `${v}%`}
					/>
					<SliderControl
						label={tSettings("effects.shadow")}
						value={shadowIntensity}
						min={0}
						max={1}
						step={0.01}
						onChange={(v) => frame.onChange({ shadowIntensity: v })}
						formatValue={(v) => `${Math.round(v * 100)}%`}
					/>
					{/* The slider stays the simple control; at 100% each detail reproduces it exactly. */}
					{shadowIntensity > 0 ? (
						<FineTune
							id="look.shadow"
							label={tSettings("effects.shadowFineTune", "Fine-tune shadow")}
						>
							{shadowDetailSlider(
								"size",
								tSettings("effects.shadowSize", "Shadow size"),
							)}
							{shadowDetailSlider(
								"opacity",
								tSettings("effects.shadowOpacity", "Shadow opacity"),
							)}
							{shadowDetailSlider(
								"blur",
								tSettings("effects.shadowBlur", "Shadow blur"),
							)}
						</FineTune>
					) : null}
					<FineTune
						id="look.padding"
						label={tSettings("fineTune.paddingPerSide", "Padding per side")}
						defaultOpen={!paddingLinked}
					>
						<ToggleRow
							label={tSettings(
								"effects.samePaddingAllSides",
								"Same padding on all sides",
							)}
							checked={paddingLinked}
							onCheckedChange={togglePaddingLink}
						/>
						{paddingLinked ? null : (
							<div className="grid grid-cols-2 gap-x-4 gap-y-4">
								{paddingSlider(
									"top",
									tSettings("effects.paddingTop", "Top"),
									ADVANCED_VERTICAL_PADDING_MAX,
								)}
								{paddingSlider(
									"bottom",
									tSettings("effects.paddingBottom", "Bottom"),
									ADVANCED_VERTICAL_PADDING_MAX,
								)}
								{paddingSlider(
									"left",
									tSettings("effects.paddingLeft", "Left"),
									100,
								)}
								{paddingSlider(
									"right",
									tSettings("effects.paddingRight", "Right"),
									100,
								)}
							</div>
						)}
					</FineTune>
					<ToggleRow
						label={tSettings("effects.border", "Border")}
						description={tSettings(
							"effects.borderDescription",
							"A line around the recording that follows its corners.",
						)}
						checked={frameBorder.enabled}
						onCheckedChange={(enabled) => updateBorder({ enabled })}
					/>
					{frameBorder.enabled ? (
						<>
							<SliderControl
								label={tSettings("effects.borderWidth", "Border width")}
								value={frameBorder.width}
								min={FRAME_BORDER_WIDTH_MIN}
								max={FRAME_BORDER_WIDTH_MAX}
								step={0.5}
								onChange={(v) => updateBorder({ width: v })}
								formatValue={(v) => `${v}px`}
							/>
							<div className="grid gap-2">
								<Label id={borderColorLabelId} className="text-xs font-medium">
									{tSettings("effects.borderColor", "Border color")}
								</Label>
								<fieldset
									aria-labelledby={borderColorLabelId}
									className="flex min-w-auto flex-col gap-3"
								>
									<ColorPalette
										className="flex-nowrap justify-between gap-0 [&>*]:size-7"
										color={frameBorder.color}
										colors={FRAME_BORDER_COLOR_OPTIONS}
										onChange={({ hex }) => updateBorder({ color: hex })}
									/>
									<ColorControl
										label={tSettings(
											"effects.customBorderColor",
											"Custom border color",
										)}
										value={frameBorder.color}
										onChange={(color) => updateBorder({ color })}
									/>
								</fieldset>
							</div>
							<SliderControl
								label={tSettings("effects.borderOpacity", "Border opacity")}
								value={frameBorder.opacity}
								min={0}
								max={1}
								step={0.01}
								onChange={(v) => updateBorder({ opacity: v })}
								formatValue={(v) => `${Math.round(v * 100)}%`}
							/>
						</>
					) : null}
				</InspectorGroup>

				<DeviceFrameSection
					deviceFrame={frame.value.deviceFrame}
					onDeviceFrameChange={(deviceFrame) => frame.onChange({ deviceFrame })}
				/>

				<ColorGradeSection
					colorGrade={frame.value.colorGrade}
					onColorGradeChange={(colorGrade) => frame.onChange({ colorGrade })}
				/>
			</InspectorStack>
		</InspectorPanel>
	);
}
