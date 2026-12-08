import { useEffect, useMemo, useState } from "react";
import { loadAppSetting, saveAppSetting } from "@/lib/appSettings";
import type {
	ExportEncodingMode,
	ExportFormat,
	ExportMp4FrameRate,
	ExportQuality,
	ExportVideoCodec,
} from "@/lib/exporter";
import type { GifFrameRate, GifSize } from "@/lib/exporter/gifExport";
import { type CaptionCue, filterExportableCaptionCues } from "@/lib/scene/model/captions";
import type { CaptionSidecarFormat } from "../../../../shared/ipc/types";
import { saveEditorPreferences } from "../presets/editorPreferences";
import { useEditorRefs, useEditorTimeline } from "../state/editorStore";
import { getExportOutputDurationMs } from "./exportEstimate";

const DEFAULT_MP4_EXPORT_FRAME_RATE: ExportMp4FrameRate = 30;
const CAPTION_SIDECAR_FORMAT_STORAGE_KEY = "framelo.export.captionSidecarFormat";

export function normalizeCaptionSidecarFormat(value: unknown): CaptionSidecarFormat {
	return value === "srt" || value === "vtt" || value === "both" ? value : "both";
}

function loadInitialCaptionSidecarFormat(): CaptionSidecarFormat {
	return normalizeCaptionSidecarFormat(
		loadAppSetting<unknown>(CAPTION_SIDECAR_FORMAT_STORAGE_KEY),
	);
}

/** The export sheet's settings (kept as preferences) and what they derive from the edit. */
export function useExportSettings(
	effectiveCaptionRegions: readonly Pick<CaptionCue, "startMs" | "endMs" | "text">[],
) {
	const preferences = useEditorRefs().initialPreferences;
	const { clipRegions: clips, speedRegions: legacySpeedRegions } = useEditorTimeline().edit;
	const [includeCaptionSidecar, setIncludeCaptionSidecar] = useState(
		preferences.includeCaptionSidecar,
	);
	const [captionSidecarFormat, setCaptionSidecarFormat] = useState<CaptionSidecarFormat>(
		loadInitialCaptionSidecarFormat,
	);
	const [exportQuality, setExportQuality] = useState<ExportQuality>(preferences.exportQuality);
	const [exportEncodingMode, setExportEncodingMode] = useState<ExportEncodingMode>(
		preferences.exportEncodingMode,
	);
	const [mp4FrameRate, setMp4FrameRate] = useState<ExportMp4FrameRate>(
		preferences.mp4FrameRate ?? DEFAULT_MP4_EXPORT_FRAME_RATE,
	);
	const [exportVideoCodec, setExportVideoCodec] = useState<ExportVideoCodec>(
		preferences.exportVideoCodec,
	);
	// The sheet opens on MP4 (preferences normalize any legacy value to it); GIF is per export.
	const [exportFormat, setExportFormat] = useState<ExportFormat>(preferences.exportFormat);
	const [gifFrameRate, setGifFrameRate] = useState<GifFrameRate>(preferences.gifExportFrameRate);
	const [gifSize, setGifSize] = useState<GifSize>(preferences.gifExportSize);
	useEffect(() => {
		saveEditorPreferences({
			includeCaptionSidecar,
			exportQuality,
			exportEncodingMode,
			mp4FrameRate,
			exportVideoCodec,
			exportFormat: "mp4",
			gifExportFrameRate: gifFrameRate,
			gifExportSize: gifSize,
		});
	}, [
		includeCaptionSidecar,
		exportQuality,
		exportEncodingMode,
		mp4FrameRate,
		exportVideoCodec,
		gifFrameRate,
		gifSize,
	]);
	useEffect(() => {
		saveAppSetting(CAPTION_SIDECAR_FORMAT_STORAGE_KEY, captionSidecarFormat);
	}, [captionSidecarFormat]);

	const captionSidecarCues = useMemo(
		() => filterExportableCaptionCues(effectiveCaptionRegions),
		[effectiveCaptionRegions],
	);

	/** Length of the exported video, for the size estimate; null when it can't be projected. */
	const outputDurationMs = useMemo(
		() => getExportOutputDurationMs(clips, legacySpeedRegions),
		[clips, legacySpeedRegions],
	);

	return useMemo(
		() => ({
			includeCaptionSidecar,
			setIncludeCaptionSidecar,
			captionSidecarFormat,
			setCaptionSidecarFormat,
			exportQuality,
			setExportQuality,
			exportEncodingMode,
			setExportEncodingMode,
			mp4FrameRate,
			setMp4FrameRate,
			exportVideoCodec,
			setExportVideoCodec,
			exportFormat,
			setExportFormat,
			gifFrameRate,
			setGifFrameRate,
			gifSize,
			setGifSize,
			captionSidecarCues,
			outputDurationMs,
		}),
		[
			includeCaptionSidecar,
			captionSidecarFormat,
			exportQuality,
			exportEncodingMode,
			mp4FrameRate,
			exportVideoCodec,
			exportFormat,
			gifFrameRate,
			gifSize,
			captionSidecarCues,
			outputDurationMs,
		],
	);
}

/** The export settings as the editor root hands them to the export sheet. */
export type ExportSettingsState = ReturnType<typeof useExportSettings>;
