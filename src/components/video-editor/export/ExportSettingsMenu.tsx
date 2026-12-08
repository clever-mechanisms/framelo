import { Description, Label, Radio, RadioGroup } from "@heroui/react";
import type { ReactNode } from "react";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { FilmSlate, FolderSimple, GearSix, MonitorIcon, ShareNetwork } from "@/components/ui/icons";
import { SettingsRow } from "@/components/ui/SettingsRow";
import { Switch } from "@/components/ui/switch";
import { useScopedT } from "@/contexts/I18nContext";
import type { ExportEncodingMode, ExportMp4FrameRate, ExportVideoCodec } from "@/lib/exporter";
import { MP4_FRAME_RATES } from "@/lib/exporter";
import { cn } from "@/lib/utils";
import type { CaptionSidecarFormat } from "../../../../shared/ipc/types";
import { FineTune } from "../controls/FineTune";
import { HINT_CLASS } from "../controls/primitives";
import { ExportFieldLabel } from "./ExportFieldLabel";
import {
	EXPORT_DESTINATION_IDS,
	EXPORT_QUALITIES,
	type ExportDestinationId,
	resolveAvailableQuality,
} from "./exportDestinations";
import { EXPORT_QUALITY_SHORT_SIDE } from "./exportDimensions";
import { ExportFormatPicker, GifExportOptions } from "./GifExportOptions";
import type { ExportDimensions } from "./useExportDimensions";
import type { ExportSettingsState } from "./useExportSettings";

const ENCODING_MODES: readonly ExportEncodingMode[] = ["fast", "balanced", "quality"];
const VIDEO_CODECS: readonly ExportVideoCodec[] = ["h264", "hevc"];
const CAPTION_SIDECAR_FORMATS: readonly CaptionSidecarFormat[] = ["srt", "vtt", "both"];

const CAPTION_SIDECAR_FORMAT_FALLBACKS: Record<CaptionSidecarFormat, string> = {
	srt: "SRT",
	vtt: "VTT",
	both: "Both",
};

const DESTINATION_FALLBACKS: Record<ExportDestinationId, { label: string; description: string }> = {
	web: { label: "YouTube or a website", description: "Widescreen, up to 1080p at 60 fps" },
	social: {
		label: "X or LinkedIn",
		description: "Widescreen, up to 1080p at 30 fps, smaller file",
	},
	vertical: {
		label: "Reels, Shorts, TikTok",
		description: "Vertical 9:16 canvas, up to 1080p",
	},
	best: { label: "Best quality", description: "Original size and shape, most detail" },
	custom: { label: "Custom", description: "Choose every setting yourself" },
};

const ENCODING_FALLBACKS: Record<ExportEncodingMode, { label: string; hint: string }> = {
	fast: {
		label: "Smaller",
		hint: "Smallest file and fastest export. Fine detail can look softer.",
	},
	balanced: { label: "Balanced", hint: "Sharp text at a reasonable file size." },
	quality: { label: "Best", hint: "Keeps the most detail. Largest file." },
};

const CODEC_FALLBACKS: Record<ExportVideoCodec, { label: string; description: string }> = {
	h264: { label: "H.264", description: "Plays everywhere. Recommended." },
	hevc: {
		label: "HEVC",
		description: "About 30% smaller. Won't play in Firefox or on some older Windows PCs.",
	},
};

function VerticalIcon({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
			<rect
				x="7"
				y="2.75"
				width="10"
				height="18.5"
				rx="2.25"
				stroke="currentColor"
				strokeWidth="1.5"
			/>
			<path d="M10.5 18h3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
		</svg>
	);
}

const DESTINATION_ICONS: Record<ExportDestinationId, (props: { className?: string }) => ReactNode> =
	{
		web: MonitorIcon,
		social: ShareNetwork,
		vertical: VerticalIcon,
		best: FilmSlate,
		custom: GearSix,
	};

/**
 * Destination cards: outlined on the sheet so their muted descriptions keep their contrast, a
 * quiet fill on hover, and selection as an accent ring on the soft accent fill. The text stays
 * neutral; only the icon turns accent.
 */
const OPTION_CARD_CLASS =
	"group h-auto w-full flex-col !items-start !justify-start gap-1 rounded-xl bg-transparent px-3 py-2.5 text-left text-foreground shadow-[inset_0_0_0_1px_var(--border)] transition-[background-color,box-shadow] duration-150 data-[hovered=true]:!bg-default/60 data-[selected=true]:!bg-accent-soft data-[selected=true]:!text-foreground data-[selected=true]:shadow-[inset_0_0_0_1.5px_var(--accent)]";

interface ExportSettingsMenuProps {
	settings: ExportSettingsState;
	dimensions: ExportDimensions;
	/** null while the settings are the untouched defaults, which match no destination. */
	destination: ExportDestinationId | null;
	onDestinationChange: (destination: ExportDestinationId) => void;
	showCaptionSidecarOption: boolean;
}

/** The export sheet's settings: destination quick picks, then every export option. */
export function ExportSettingsMenu({
	settings,
	dimensions,
	destination,
	onDestinationChange,
	showCaptionSidecarOption,
}: ExportSettingsMenuProps) {
	const tSettings = useScopedT("settings");
	const {
		exportQuality,
		setExportQuality,
		exportEncodingMode,
		setExportEncodingMode,
		mp4FrameRate,
		setMp4FrameRate,
		exportVideoCodec,
		setExportVideoCodec,
		includeCaptionSidecar,
		setIncludeCaptionSidecar,
		captionSidecarFormat,
		setCaptionSidecarFormat,
		exportFormat,
		setExportFormat,
	} = settings;
	const { mp4OutputDimensions } = dimensions;
	// A step above the canvas size exports the original size, so Original shows as selected.
	const selectedQuality = resolveAvailableQuality(mp4OutputDimensions, exportQuality);
	const output = mp4OutputDimensions[selectedQuality];
	const isQualityAvailable = (quality: (typeof EXPORT_QUALITIES)[number]) =>
		resolveAvailableQuality(mp4OutputDimensions, quality) === quality;
	const hasUnavailableQuality = !EXPORT_QUALITIES.every(isQualityAvailable);
	const destinationTitle = tSettings("export.destination.title", "Where is this video going?");
	const resolutionTitle = tSettings("export.resolutionTitle", "Resolution");
	const smoothnessTitle = tSettings("export.smoothnessTitle", "Smoothness");
	const qualityTitle = tSettings("export.qualityTitle", "Quality");
	const captionSidecarTitle = tSettings("export.captionSidecar.title", "Export captions file");
	const formatPicker = <ExportFormatPicker value={exportFormat} onChange={setExportFormat} />;

	if (exportFormat === "gif") {
		return (
			<div className="flex flex-col gap-6">
				{formatPicker}
				<GifExportOptions settings={settings} dimensions={dimensions} />
				<SaveLocationNote />
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-6">
			{formatPicker}
			<section className="flex flex-col gap-2">
				<ExportFieldLabel>{destinationTitle}</ExportFieldLabel>
				<ChoiceGroup
					aria-label={destinationTitle}
					value={destination ?? undefined}
					onValueChange={(value) => onDestinationChange(value as ExportDestinationId)}
					// Each card spans two rows of the sheet's grid as a subgrid, so in every card
					// of a row the description starts on the same line, even where a title wraps.
					className="grid grid-cols-6 gap-2"
				>
					{EXPORT_DESTINATION_IDS.map((id, index) => {
						const Icon = DESTINATION_ICONS[id];
						const label = tSettings(
							`export.destination.${id}.label`,
							DESTINATION_FALLBACKS[id].label,
						);
						return (
							<ChoiceItem
								key={id}
								value={id}
								textValue={label}
								// Three picks on the first row, two wider ones on the second.
								className={`${OPTION_CARD_CLASS} row-span-2 grid grid-rows-subgrid ${index < 3 ? "col-span-2" : "col-span-3"}`}
							>
								<span className="flex items-start gap-2 text-sm font-medium">
									<Icon className="mt-0.5 size-4 shrink-0 self-start text-muted transition-colors duration-150 group-data-[selected=true]:text-accent" />
									{label}
								</span>
								<span className="text-xs font-normal leading-snug text-muted">
									{tSettings(
										`export.destination.${id}.description`,
										DESTINATION_FALLBACKS[id].description,
									)}
								</span>
							</ChoiceItem>
						);
					})}
				</ChoiceGroup>
			</section>

			<section className="flex flex-col gap-2">
				<ExportFieldLabel
					aside={tSettings("export.outputSize", "Output {{width}} × {{height}}", {
						width: output.width,
						height: output.height,
					})}
				>
					{resolutionTitle}
				</ExportFieldLabel>
				<ChoiceGroup
					aria-label={resolutionTitle}
					value={selectedQuality}
					onValueChange={(value) =>
						setExportQuality(value as (typeof EXPORT_QUALITIES)[number])
					}
					className="grid grid-cols-4 gap-2"
				>
					{EXPORT_QUALITIES.map((quality) => (
						<ChoiceItem
							key={quality}
							value={quality}
							isDisabled={!isQualityAvailable(quality)}
							className="w-full tabular-nums"
						>
							{quality === "source"
								? tSettings("export.resolutionOriginal", "Original")
								: `${EXPORT_QUALITY_SHORT_SIDE[quality]}p`}
						</ChoiceItem>
					))}
				</ChoiceGroup>
				{hasUnavailableQuality ? (
					<p className={HINT_CLASS}>
						{tSettings(
							"export.resolutionAboveSource",
							"Sizes larger than the original ({{width}} × {{height}}) aren't offered.",
							{
								width: mp4OutputDimensions.source.width,
								height: mp4OutputDimensions.source.height,
							},
						)}
					</p>
				) : null}
			</section>

			{/* Two equal columns of three equal chips: every chip in the row has the same size. */}
			<div className="grid grid-cols-2 items-start gap-4">
				<section className="flex min-w-0 flex-col gap-2">
					<ExportFieldLabel>{smoothnessTitle}</ExportFieldLabel>
					<ChoiceGroup
						aria-label={smoothnessTitle}
						value={String(mp4FrameRate)}
						onValueChange={(value) =>
							setMp4FrameRate(Number(value) as ExportMp4FrameRate)
						}
						className="grid grid-cols-3 gap-2"
					>
						{MP4_FRAME_RATES.map((rate) => (
							<ChoiceItem
								key={rate}
								value={String(rate)}
								className="w-full min-w-0 whitespace-nowrap px-1 tabular-nums"
							>
								{tSettings("export.frameRate", "{{fps}} fps", { fps: rate })}
							</ChoiceItem>
						))}
					</ChoiceGroup>
				</section>
				<section className="flex min-w-0 flex-col gap-2">
					<ExportFieldLabel>{qualityTitle}</ExportFieldLabel>
					<ChoiceGroup
						aria-label={qualityTitle}
						value={exportEncodingMode}
						onValueChange={(value) =>
							setExportEncodingMode(value as ExportEncodingMode)
						}
						className="grid grid-cols-3 gap-2"
					>
						{ENCODING_MODES.map((mode) => (
							<ChoiceItem
								key={mode}
								value={mode}
								className="w-full min-w-0 whitespace-nowrap px-1"
							>
								{tSettings(
									`export.encodingLevel.${mode}`,
									ENCODING_FALLBACKS[mode].label,
								)}
							</ChoiceItem>
						))}
					</ChoiceGroup>
					{/* Every hint shares one grid cell, so the cell is as tall as the longest one
					    and the sheet does not jump when the hint changes. */}
					<div className="grid">
						{ENCODING_MODES.map((mode) => (
							<p
								key={mode}
								aria-hidden={mode !== exportEncodingMode || undefined}
								className={cn(
									HINT_CLASS,
									"col-start-1 row-start-1",
									mode !== exportEncodingMode && "invisible",
								)}
							>
								{tSettings(
									`export.encodingHint.${mode}`,
									ENCODING_FALLBACKS[mode].hint,
								)}
							</p>
						))}
					</div>
				</section>
			</div>

			<FineTune
				id="export.moreOptions"
				label={tSettings("export.moreOptions", "More options")}
			>
				<RadioGroup
					value={exportVideoCodec}
					onChange={(value) => setExportVideoCodec(value as ExportVideoCodec)}
					className="flex flex-col gap-1.5"
				>
					<ExportFieldLabel>{tSettings("export.codecTitle", "Codec")}</ExportFieldLabel>
					{/* A compact pick-one list: rows, not cards; the radio carries the choice. */}
					<div className="-mx-2 flex flex-col">
						{VIDEO_CODECS.map((codec) => (
							<Radio
								key={codec}
								value={codec}
								className="group mt-0 rounded-lg px-2 py-1.5 transition-colors duration-150 hover:bg-default/60"
							>
								<Radio.Content className="w-full items-start gap-2.5">
									{/* HeroUI's control has no ring, so it vanishes on the dark sheet. */}
									<Radio.Control className="mt-0.5 shadow-[inset_0_0_0_1px_var(--control-track)] group-data-[selected]:shadow-none">
										<Radio.Indicator />
									</Radio.Control>
									<div className="flex min-w-0 flex-col gap-0.5">
										<Label className="text-sm font-medium text-foreground">
											{CODEC_FALLBACKS[codec].label}
										</Label>
										<Description className={HINT_CLASS}>
											{tSettings(
												`export.codec.${codec}Description`,
												CODEC_FALLBACKS[codec].description,
											)}
										</Description>
									</div>
								</Radio.Content>
							</Radio>
						))}
					</div>
				</RadioGroup>
				{showCaptionSidecarOption ? (
					<div className="flex flex-col gap-2">
						<SettingsRow
							title={captionSidecarTitle}
							description={tSettings(
								"export.captionSidecar.hint",
								"Save .srt and .vtt files next to your exported video.",
							)}
						>
							<Switch
								aria-label={captionSidecarTitle}
								checked={includeCaptionSidecar}
								onCheckedChange={setIncludeCaptionSidecar}
							/>
						</SettingsRow>
						{includeCaptionSidecar ? (
							<ChoiceGroup
								variant="segmented"
								aria-label={tSettings(
									"export.captionSidecar.formatLabel",
									"Subtitle file format",
								)}
								value={captionSidecarFormat}
								onValueChange={(value) =>
									setCaptionSidecarFormat(value as CaptionSidecarFormat)
								}
							>
								{CAPTION_SIDECAR_FORMATS.map((format) => (
									<ChoiceItem key={format} value={format}>
										{tSettings(
											`export.captionSidecar.format.${format}`,
											CAPTION_SIDECAR_FORMAT_FALLBACKS[format],
										)}
									</ChoiceItem>
								))}
							</ChoiceGroup>
						) : null}
					</div>
				) : null}
			</FineTune>

			<SaveLocationNote />
		</div>
	);
}

function SaveLocationNote() {
	const tSettings = useScopedT("settings");
	return (
		// A note, not an action: no card, just a quiet icon and two short lines.
		<div className="flex items-start gap-2">
			<FolderSimple className="mt-px size-4 shrink-0 text-muted" />
			<div className="flex min-w-0 flex-col gap-0.5">
				<p className="text-xs font-medium text-foreground">
					{tSettings("export.saveLocation.title", "You pick where to save it")}
				</p>
				<p className={HINT_CLASS}>
					{tSettings(
						"export.saveLocation.hint",
						"A save window opens when the export is done. It starts in Downloads.",
					)}
				</p>
			</div>
		</div>
	);
}
