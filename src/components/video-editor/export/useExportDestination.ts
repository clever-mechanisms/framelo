import { useCallback, useEffect, useRef, useState } from "react";
import type { AspectRatio } from "@/utils/aspectRatioUtils";
import {
	type ExportDestinationId,
	isDefaultExportSettings,
	isPortraitOutput,
	matchExportDestination,
	resolveDestinationAspectRatio,
	resolveExportDestinationSettings,
} from "./exportDestinations";
import type { ExportDimensions } from "./useExportDimensions";
import type { ExportSettingsState } from "./useExportSettings";

/** The project canvas while the sheet is open: picks preview another shape on it. */
type SheetCanvasSession = {
	/** The shape the project had when the sheet opened. */
	projectAspectRatio: AspectRatio;
	/** A pick changed the canvas. */
	changed: boolean;
};

/**
 * Which destination quick pick is selected, and applying one. The selection follows the
 * settings: changing a value a destination sets makes the sheet show "Custom", and the
 * untouched defaults show no card. A pick that needs another canvas shape (vertical, or
 * widescreen on a vertical project) shows it in the preview right away. Closing the sheet
 * puts the project's shape back unless an export produced a file with the picked shape
 * (saved, or rendered and waiting for "Save again"). A cancelled or failed export keeps
 * nothing, so it restores the shape too. Closing the sheet while an export is still
 * rendering doesn't stop it, so the shape waits until that export finishes, fails or is
 * cancelled.
 */
export function useExportDestination({
	open,
	isExporting,
	hasExportResult,
	settings,
	dimensions,
}: {
	open: boolean;
	/** An export is rendering or saving; it keeps going when the sheet closes. */
	isExporting: boolean;
	/** The export produced a file: saved, or rendered and waiting to be saved again. */
	hasExportResult: boolean;
	settings: ExportSettingsState;
	dimensions: ExportDimensions;
}) {
	const {
		exportQuality,
		setExportQuality,
		exportEncodingMode,
		setExportEncodingMode,
		mp4FrameRate,
		setMp4FrameRate,
		exportVideoCodec,
		setExportVideoCodec,
	} = settings;
	const {
		aspectRatio,
		setAspectRatio,
		mp4OutputDimensions,
		getMp4OutputDimensionsForAspectRatio,
	} = dimensions;
	const [customPicked, setCustomPicked] = useState(false);
	const sessionRef = useRef<SheetCanvasSession | null>(null);

	useEffect(() => {
		if (open) {
			if (!sessionRef.current) {
				sessionRef.current = {
					projectAspectRatio: aspectRatio,
					changed: false,
				};
				setCustomPicked(false);
			}
			return;
		}
		const session = sessionRef.current;
		// A running export decides: it either produces the file or restores the shape.
		if (!session || isExporting) return;
		sessionRef.current = null;
		if (session.changed && !hasExportResult && aspectRatio !== session.projectAspectRatio) {
			setAspectRatio(session.projectAspectRatio);
		}
	}, [open, isExporting, hasExportResult, aspectRatio, setAspectRatio]);

	const current = {
		quality: exportQuality,
		encodingMode: exportEncodingMode,
		frameRate: mp4FrameRate,
		videoCodec: exportVideoCodec,
	};
	const matched = matchExportDestination({
		...current,
		aspectRatio,
		dimensions: mp4OutputDimensions,
	});
	const unmatchedDestination = isDefaultExportSettings(current) ? null : "custom";
	const destination: ExportDestinationId | null = customPicked
		? "custom"
		: (matched ?? unmatchedDestination);

	const selectDestination = useCallback(
		(id: ExportDestinationId) => {
			if (id === "custom") {
				setCustomPicked(true);
				return;
			}
			setCustomPicked(false);
			const session = sessionRef.current;
			const targetAspectRatio = resolveDestinationAspectRatio(id, {
				current: aspectRatio,
				projectAspectRatio: session?.projectAspectRatio ?? aspectRatio,
				isPortrait: (shape) =>
					isPortraitOutput(getMp4OutputDimensionsForAspectRatio(shape)),
			});
			const next = resolveExportDestinationSettings(
				id,
				getMp4OutputDimensionsForAspectRatio(targetAspectRatio),
			);
			if (targetAspectRatio !== aspectRatio) {
				setAspectRatio(targetAspectRatio);
				if (session) session.changed = true;
			}
			setExportQuality(next.quality);
			setExportEncodingMode(next.encodingMode);
			setMp4FrameRate(next.frameRate);
			setExportVideoCodec(next.videoCodec);
		},
		[
			aspectRatio,
			setAspectRatio,
			getMp4OutputDimensionsForAspectRatio,
			setExportQuality,
			setExportEncodingMode,
			setMp4FrameRate,
			setExportVideoCodec,
		],
	);

	return { destination, selectDestination };
}
