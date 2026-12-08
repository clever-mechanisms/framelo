// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/FrameButton.tsx

import { Description } from "@heroui/react";
import { useId, useMemo } from "react";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { Input } from "@/components/ui/input";
import { useI18n, useScopedT } from "@/contexts/I18nContext";
import {
	buildDeviceFrameSvg,
	DEFAULT_DEVICE_FRAME,
	DEVICE_FRAME_STYLES,
	DEVICE_FRAME_TEXT_MAX_LENGTH,
	type DeviceFrameSettings,
	type DeviceFrameStyle,
	type DeviceFrameTheme,
	getDeviceFrameCardRect,
} from "@/lib/scene/frame/deviceFrame";
import { cn } from "@/lib/utils";
import {
	FIELD_32_CLASS,
	FieldRow,
	HINT_CLASS,
	InspectorGroup,
	ResetButton,
} from "../controls/primitives";

export type DeviceFrameSectionProps = {
	deviceFrame?: DeviceFrameSettings;
	onDeviceFrameChange?: (frame: DeviceFrameSettings) => void;
};

const STYLE_FALLBACKS: Record<DeviceFrameStyle, { label: string; description: string }> = {
	none: { label: "None", description: "Shows the recording as it is." },
	macOS: { label: "macOS", description: "A macOS window title bar with traffic lights." },
	windows: { label: "Windows", description: "A Windows title bar with window controls." },
	browser: { label: "Browser", description: "A browser toolbar with an address bar." },
	macbook: {
		label: "MacBook",
		description:
			"A laptop around the recording. It casts its own shadow, so Shadow and Border don't apply.",
	},
};

const THEME_FALLBACKS: Record<DeviceFrameTheme, string> = { dark: "Dark", light: "Light" };

/** A small picture of a frame style around a placeholder recording, from the real chrome SVG. */
function getStyleThumbnailUrl(style: DeviceFrameStyle, theme: DeviceFrameTheme): string {
	const contentHeight = 40;
	const content = { x: 0, y: 0, width: contentHeight * 1.6, height: contentHeight };
	const card = getDeviceFrameCardRect(style, content);
	const offsetX = content.x - card.x;
	const offsetY = content.y - card.y;
	const chrome =
		buildDeviceFrameSvg(
			{ style, theme, url: "", title: "" },
			card.width,
			card.height,
			contentHeight,
		) ?? "";
	const svg =
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${card.width} ${card.height}">` +
		`<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#93C5FD"/><stop offset="1" stop-color="#64748B"/></linearGradient></defs>` +
		chrome +
		`<rect x="${offsetX}" y="${offsetY}" width="${content.width}" height="${content.height}" rx="${style === "none" ? 3 : 0}" fill="url(#g)"/>` +
		"</svg>";
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Look tab "Window frame" group: none, window, browser or laptop chrome around the recording. */
export function DeviceFrameSection({
	deviceFrame = DEFAULT_DEVICE_FRAME,
	onDeviceFrameChange,
}: DeviceFrameSectionProps) {
	const tSettings = useScopedT("settings");
	const { t } = useI18n();
	const titleLabelId = useId();
	const urlLabelId = useId();
	const update = (patch: Partial<DeviceFrameSettings>) =>
		onDeviceFrameChange?.({ ...deviceFrame, ...patch });
	const styleLabel = (style: DeviceFrameStyle) =>
		tSettings(`deviceFrame.styles.${style}.label`, STYLE_FALLBACKS[style].label);
	const thumbnails = useMemo(
		() =>
			Object.fromEntries(
				DEVICE_FRAME_STYLES.map((style) => [
					style,
					getStyleThumbnailUrl(style, deviceFrame.theme),
				]),
			) as Record<DeviceFrameStyle, string>,
		[deviceFrame.theme],
	);
	const isDefault =
		deviceFrame.style === DEFAULT_DEVICE_FRAME.style &&
		deviceFrame.theme === DEFAULT_DEVICE_FRAME.theme &&
		deviceFrame.url === DEFAULT_DEVICE_FRAME.url &&
		deviceFrame.title === DEFAULT_DEVICE_FRAME.title;
	const hasTitle = deviceFrame.style === "macOS" || deviceFrame.style === "windows";

	return (
		<InspectorGroup
			title={tSettings("deviceFrame.title", "Window frame")}
			action={
				isDefault ? null : (
					<ResetButton
						label={t("common.actions.reset", "Reset")}
						ariaLabel={tSettings("deviceFrame.reset", "Reset window frame")}
						onClick={() => onDeviceFrameChange?.({ ...DEFAULT_DEVICE_FRAME })}
					/>
				)
			}
		>
			<div data-device-frame-styles>
				<ChoiceGroup
					aria-label={tSettings("deviceFrame.stylesLabel", "Frame style")}
					value={deviceFrame.style}
					onValueChange={(value) => update({ style: value as DeviceFrameStyle })}
					className="grid grid-cols-3 gap-2"
				>
					{DEVICE_FRAME_STYLES.map((style) => {
						const label = styleLabel(style);
						return (
							<ChoiceItem
								key={style}
								value={style}
								textValue={label}
								className="h-auto min-w-0 flex-col gap-1 px-1 py-1.5 text-xs leading-tight"
							>
								<img
									alt=""
									aria-hidden="true"
									src={thumbnails[style]}
									className="h-7 w-full object-contain"
									draggable={false}
								/>
								<span className="max-w-full truncate">{label}</span>
							</ChoiceItem>
						);
					})}
				</ChoiceGroup>
			</div>
			<Description className={HINT_CLASS} data-device-frame-description>
				{tSettings(
					`deviceFrame.styles.${deviceFrame.style}.description`,
					STYLE_FALLBACKS[deviceFrame.style].description,
				)}
			</Description>

			{deviceFrame.style !== "none" && (
				<>
					<FieldRow label={tSettings("deviceFrame.theme", "Theme")}>
						{/* Two short options in one row: the segmented track (RULES.md "Choices"). */}
						<div className="w-full">
							<ChoiceGroup
								variant="segmented"
								aria-label={tSettings("deviceFrame.theme", "Theme")}
								value={deviceFrame.theme}
								onValueChange={(value) =>
									update({ theme: value as DeviceFrameTheme })
								}
							>
								{(["dark", "light"] as const).map((theme) => (
									<ChoiceItem key={theme} value={theme}>
										{tSettings(
											`deviceFrame.themes.${theme}`,
											THEME_FALLBACKS[theme],
										)}
									</ChoiceItem>
								))}
							</ChoiceGroup>
						</div>
					</FieldRow>
					{hasTitle ? (
						<FieldRow
							label={tSettings("deviceFrame.windowTitle", "Window title")}
							labelId={titleLabelId}
						>
							<Input
								aria-labelledby={titleLabelId}
								value={deviceFrame.title}
								maxLength={DEVICE_FRAME_TEXT_MAX_LENGTH}
								onChange={(event) => update({ title: event.target.value })}
								className={cn("w-full min-w-0", FIELD_32_CLASS)}
								placeholder={tSettings(
									"deviceFrame.windowTitlePlaceholder",
									"No title",
								)}
							/>
						</FieldRow>
					) : null}
					{deviceFrame.style === "browser" ? (
						<FieldRow
							label={tSettings("deviceFrame.url", "Address")}
							labelId={urlLabelId}
						>
							<Input
								aria-labelledby={urlLabelId}
								value={deviceFrame.url}
								maxLength={DEVICE_FRAME_TEXT_MAX_LENGTH}
								onChange={(event) => update({ url: event.target.value })}
								className={cn("w-full min-w-0", FIELD_32_CLASS)}
								placeholder="example.com"
							/>
						</FieldRow>
					) : null}
				</>
			)}
		</InspectorGroup>
	);
}
