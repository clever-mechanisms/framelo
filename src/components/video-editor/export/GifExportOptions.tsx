// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src/routes/editor/ExportPage.tsx
// (MP4/GIF format choice, GIF frame rates 10-30 and the 720p/1080p GIF sizes).
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import { useScopedT } from "@/contexts/I18nContext";
import type { ExportFormat } from "@/lib/exporter";
import {
	GIF_FRAME_RATES,
	GIF_SIZES,
	type GifFrameRate,
	type GifSize,
	gifSizeToExportQuality,
} from "@/lib/exporter/gifExport";
import { HINT_CLASS } from "../controls/primitives";
import { ExportFieldLabel } from "./ExportFieldLabel";
import { resolveAvailableQuality } from "./exportDestinations";
import type { ExportDimensions } from "./useExportDimensions";
import type { ExportSettingsState } from "./useExportSettings";

const EXPORT_FORMATS: readonly ExportFormat[] = ["mp4", "gif"];

/** MP4 or GIF, at the top of the export sheet. */
export function ExportFormatPicker({
	value,
	onChange,
}: {
	value: ExportFormat;
	onChange: (format: ExportFormat) => void;
}) {
	const tSettings = useScopedT("settings");
	const title = tSettings("export.format.title", "Format");
	return (
		<section className="flex flex-col gap-2">
			<ExportFieldLabel>{title}</ExportFieldLabel>
			{/* Two short, mutually exclusive options: the segmented track (RULES.md "Choices"). */}
			<ChoiceGroup
				variant="segmented"
				aria-label={title}
				value={value}
				onValueChange={(next) => onChange(next as ExportFormat)}
			>
				{EXPORT_FORMATS.map((format) => (
					<ChoiceItem key={format} value={format}>
						{format === "gif"
							? tSettings("export.format.gif", "GIF")
							: tSettings("export.format.mp4", "MP4 video")}
					</ChoiceItem>
				))}
			</ChoiceGroup>
		</section>
	);
}

/** GIF size and frame rate. GIFs always loop and have no sound. */
export function GifExportOptions({
	settings,
	dimensions,
}: {
	settings: ExportSettingsState;
	dimensions: ExportDimensions;
}) {
	const tSettings = useScopedT("settings");
	const { gifFrameRate, setGifFrameRate, gifSize, setGifSize } = settings;
	const { mp4OutputDimensions } = dimensions;
	// Never upscaled: on a smaller canvas the output line shows the original size.
	const output =
		mp4OutputDimensions[
			resolveAvailableQuality(mp4OutputDimensions, gifSizeToExportQuality(gifSize))
		];
	const sizeTitle = tSettings("export.gif.sizeTitle", "Size");
	const frameRateTitle = tSettings("export.smoothnessTitle", "Smoothness");

	return (
		<>
			<section className="flex flex-col gap-2">
				<ExportFieldLabel
					aside={tSettings("export.outputSize", "Output {{width}} × {{height}}", {
						width: output.width,
						height: output.height,
					})}
				>
					{sizeTitle}
				</ExportFieldLabel>
				<ChoiceGroup
					aria-label={sizeTitle}
					value={gifSize}
					onValueChange={(value) => setGifSize(value as GifSize)}
					className="grid grid-cols-2 gap-2"
				>
					{GIF_SIZES.map((size) => (
						<ChoiceItem key={size} value={size} className="w-full tabular-nums">
							{size}
						</ChoiceItem>
					))}
				</ChoiceGroup>
			</section>

			<section className="flex flex-col gap-2">
				<ExportFieldLabel>{frameRateTitle}</ExportFieldLabel>
				<ChoiceGroup
					aria-label={frameRateTitle}
					value={String(gifFrameRate)}
					onValueChange={(value) => setGifFrameRate(Number(value) as GifFrameRate)}
					className="grid grid-cols-5 gap-2"
				>
					{GIF_FRAME_RATES.map((rate) => (
						<ChoiceItem
							key={rate}
							value={String(rate)}
							className="w-full min-w-0 whitespace-nowrap px-1 tabular-nums"
						>
							{tSettings("export.frameRate", "{{fps}} fps", { fps: rate })}
						</ChoiceItem>
					))}
				</ChoiceGroup>
				<p className={HINT_CLASS}>
					{tSettings(
						"export.gif.hint",
						"GIFs loop forever and have no sound. Short clips at 15 fps stay small enough to share.",
					)}
				</p>
			</section>
		</>
	);
}
