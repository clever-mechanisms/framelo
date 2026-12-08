import type { ReactElement, ReactNode } from "react";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import {
	getWebcamPreviewBorderRadius,
	getWebcamPreviewSizePreset,
	WEBCAM_PREVIEW_SHAPES,
	WEBCAM_PREVIEW_SIZE_PRESETS,
	type WebcamPreviewAppearance,
	type WebcamPreviewShape,
	type WebcamPreviewSize,
	type WebcamPreviewSizePreset,
} from "../floatingWebcamPreview";
import { hasDeviceRole } from "../recorderBarLabels";
import { useCoordinatedPopover } from "./LaunchPopoverCoordinator";
import type { DeviceOption } from "./launchPopoverTypes";
import {
	CheckSlot,
	DeviceName,
	DropdownItem,
	HudPopover,
	MenuEmptyRow,
	MenuLabel,
	MenuSeparator,
	MenuSwitchRow,
	TWO_LINE_ROW,
} from "./PopoverScaffold";

const POPOVER_ID = "webcam";
const SETTINGS_PREVIEW_SIZE: WebcamPreviewSize = { width: 96, height: 96 };
const SHAPE_SWATCH_SIZE: WebcamPreviewSize = { width: 42, height: 42 };
const SIZE_PRESETS = Object.keys(WEBCAM_PREVIEW_SIZE_PRESETS) as WebcamPreviewSizePreset[];
const SHAPE_LABEL_KEYS: Record<WebcamPreviewShape, string> = {
	circle: "recording.previewShapeCircle",
	rounded: "recording.previewShapeRounded",
	square: "recording.previewShapeSquare",
};
const SIZE_LABEL_KEYS: Record<WebcamPreviewSizePreset, string> = {
	small: "recording.previewSizeSmall",
	medium: "recording.previewSizeMedium",
	large: "recording.previewSizeLarge",
};

/**
 * A menu setting with a segmented choice at the row's end. The label starts where the other
 * rows' labels do (10px inset + 16px icon slot + 10px gap) and uses their 13/400 text. The row
 * is 40px so the 32px track keeps 4px clear of its neighbours and of the menu's edge.
 */
function MenuChoiceRow({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="flex h-10 w-full items-center gap-2.5 pl-9 pr-2.5 text-sm">
			<span className="min-w-0 flex-1 truncate" title={label}>
				{label}
			</span>
			{children}
		</div>
	);
}

/** Both menu tracks share one width, so their segments line up in a column. */
const MENU_TRACK_CLASS = "w-32 shrink-0";

export function WebcamPopover({
	trigger,
	disabled,
	webcamEnabled,
	onDisableWebcam,
	showFloatingWebcamPreview,
	onToggleFloatingPreview,
	previewAppearance,
	onPreviewAppearanceChange,
	previewSize,
	onSelectPreviewSizePreset,
	showWebcamControls,
	setWebcamPreviewNode,
	videoDevices,
	webcamDeviceId,
	selectedVideoDeviceId,
	onSelectVideoDevice,
}: {
	trigger: ReactElement;
	disabled?: boolean;
	webcamEnabled: boolean;
	onDisableWebcam: () => void;
	showFloatingWebcamPreview: boolean;
	onToggleFloatingPreview: () => void;
	previewAppearance: WebcamPreviewAppearance;
	onPreviewAppearanceChange: (patch: Partial<WebcamPreviewAppearance>) => void;
	previewSize: WebcamPreviewSize;
	onSelectPreviewSizePreset: (preset: WebcamPreviewSizePreset) => void;
	showWebcamControls: boolean;
	setWebcamPreviewNode: (node: HTMLVideoElement | null) => void;
	videoDevices: DeviceOption[];
	webcamDeviceId?: string;
	selectedVideoDeviceId?: string;
	onSelectVideoDevice: (deviceId: string) => void;
}) {
	const t = useScopedT("launch");
	const popover = useCoordinatedPopover(POPOVER_ID, disabled);
	const isSelected = (deviceId: string) =>
		webcamEnabled && (webcamDeviceId === deviceId || selectedVideoDeviceId === deviceId);

	return (
		<HudPopover
			open={popover.open}
			onOpenChange={popover.onOpenChange}
			trigger={trigger}
			align="center"
		>
			<MenuLabel>{t("recording.camera")}</MenuLabel>
			{showWebcamControls && (
				// Full menu width, 16:9 like the camera, corners matching the rows. Its inline size is
				// contained so the video's intrinsic width never widens the menu. The circle shape
				// shows as a centred circle at the frame's height; square drops the corners.
				<div className="mb-1.5 flex aspect-video w-full justify-center [contain:inline-size]">
					<div
						className={cn(
							"h-full overflow-hidden rounded-lg bg-default ring-1 ring-[var(--launch-bar-border)]",
							previewAppearance.shape === "circle" ? "aspect-square" : "w-full",
						)}
						style={
							previewAppearance.shape === "rounded"
								? undefined
								: {
										borderRadius: getWebcamPreviewBorderRadius(
											previewAppearance.shape,
											SETTINGS_PREVIEW_SIZE,
										),
									}
						}
					>
						<video
							ref={setWebcamPreviewNode}
							className="size-full object-cover"
							muted
							playsInline
							style={
								previewAppearance.mirrored ? { transform: "scaleX(-1)" } : undefined
							}
						/>
					</div>
				</div>
			)}
			{videoDevices.map((device) => (
				<DropdownItem
					key={device.deviceId}
					icon={<CheckSlot selected={isSelected(device.deviceId)} />}
					selected={isSelected(device.deviceId)}
					className={hasDeviceRole(device) ? TWO_LINE_ROW : undefined}
					onClick={() => onSelectVideoDevice(device.deviceId)}
				>
					<DeviceName device={device} />
				</DropdownItem>
			))}
			{videoDevices.length === 0 && (
				<MenuEmptyRow>{t("recording.noWebcamsFound")}</MenuEmptyRow>
			)}
			{/* "No camera" is the last pick of the same list; one separator sets off the switch. */}
			<DropdownItem
				icon={<CheckSlot selected={!webcamEnabled} />}
				selected={!webcamEnabled}
				onClick={() => {
					onDisableWebcam();
					popover.close();
				}}
			>
				{t("recording.noCamera")}
			</DropdownItem>
			{webcamEnabled ? (
				<>
					<MenuSeparator />
					<MenuSwitchRow
						checked={showFloatingWebcamPreview}
						onCheckedChange={onToggleFloatingPreview}
					>
						{t("recording.floatingPreview")}
					</MenuSwitchRow>
					<MenuSwitchRow
						checked={previewAppearance.mirrored}
						onCheckedChange={(mirrored) => onPreviewAppearanceChange({ mirrored })}
					>
						{t("recording.mirrorWebcamPreview")}
					</MenuSwitchRow>
					<MenuChoiceRow label={t("recording.previewShape")}>
						<ChoiceGroup
							aria-label={t("recording.previewShape")}
							value={previewAppearance.shape}
							onValueChange={(shape) =>
								onPreviewAppearanceChange({ shape: shape as WebcamPreviewShape })
							}
							variant="segmented"
							className={MENU_TRACK_CLASS}
						>
							{WEBCAM_PREVIEW_SHAPES.map((shape) => (
								<ChoiceItem
									key={shape}
									value={shape}
									aria-label={t(SHAPE_LABEL_KEYS[shape])}
									title={t(SHAPE_LABEL_KEYS[shape])}
								>
									{/* A 14px outline glyph with the 1px stroke Solar icons have at this size. */}
									<span
										aria-hidden
										className="block size-3.5 border border-current"
										style={{
											borderRadius: getWebcamPreviewBorderRadius(
												shape,
												SHAPE_SWATCH_SIZE,
											),
										}}
									/>
								</ChoiceItem>
							))}
						</ChoiceGroup>
					</MenuChoiceRow>
					{showFloatingWebcamPreview ? (
						<MenuChoiceRow label={t("recording.previewSize")}>
							<ChoiceGroup
								aria-label={t("recording.previewSize")}
								value={getWebcamPreviewSizePreset(previewSize) ?? undefined}
								onValueChange={(preset) =>
									onSelectPreviewSizePreset(preset as WebcamPreviewSizePreset)
								}
								variant="segmented"
								className={MENU_TRACK_CLASS}
							>
								{SIZE_PRESETS.map((preset) => (
									<ChoiceItem key={preset} value={preset}>
										{t(SIZE_LABEL_KEYS[preset])}
									</ChoiceItem>
								))}
							</ChoiceGroup>
						</MenuChoiceRow>
					) : null}
				</>
			) : null}
		</HudPopover>
	);
}
