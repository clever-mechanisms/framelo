import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	DEFAULT_MP4_CODEC,
	type ExportMp4FrameRate,
	probeSupportedMp4Dimensions,
	type SupportedMp4Dimensions,
} from "@/lib/exporter";
import { getSourceQualityBitrate } from "@/lib/exporter/exportBitrate";
import type { CropRegion } from "@/lib/scene/model/framing";
import type { AspectRatio } from "@/utils/aspectRatioUtils";
import { useEditorAppearance, useEditorPreview, useEditorRefs } from "../state/editorStore";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";
import {
	calculateMp4ExportDimensions,
	calculateMp4SourceDimensions,
	type Mp4SupportProbeSnapshot,
	shouldDebounceMp4SupportProbe,
} from "./exportDimensions";

const MP4_CROP_PROBE_DEBOUNCE_MS = 200;

type Input = {
	videoPlaybackRef: RefObject<VideoPlaybackRef | null>;
	isPreviewReady: boolean;
	aspectRatio: AspectRatio;
	/** The export sheet's vertical destination switches the canvas to 9:16. */
	onAspectRatioChange: (aspectRatio: AspectRatio) => void;
	cropRegion: CropRegion;
	mp4FrameRate: ExportMp4FrameRate;
};

function getOutputDimensionsPerQuality(width: number, height: number) {
	return {
		medium: calculateMp4ExportDimensions(width, height, "medium"),
		good: calculateMp4ExportDimensions(width, height, "good"),
		high: calculateMp4ExportDimensions(width, height, "high"),
		source: calculateMp4ExportDimensions(width, height, "source"),
	};
}

/** The MP4 output size for the open source, its crop and the canvas aspect ratio. */
export function useExportDimensions(mp4FrameRate: ExportMp4FrameRate) {
	const { videoPlaybackRef } = useEditorRefs();
	const { isPreviewReady } = useEditorPreview();
	const { aspectRatio, setAspectRatio, settings } = useEditorAppearance();
	const cropRegion = settings.crop;
	return useExportDimensionsOf({
		videoPlaybackRef,
		isPreviewReady,
		aspectRatio,
		onAspectRatioChange: setAspectRatio,
		cropRegion,
		mp4FrameRate,
	});
}

function useExportDimensionsOf({
	videoPlaybackRef,
	isPreviewReady,
	aspectRatio,
	onAspectRatioChange,
	cropRegion,
	mp4FrameRate,
}: Input) {
	const [supportedSourceDimensions, setSupportedSourceDimensions] =
		useState<SupportedMp4Dimensions>({
			width: 1920,
			height: 1080,
			capped: false,
			encoderPath: null,
		});
	const requestRef = useRef(0);
	const previousProbeRef = useRef<Mp4SupportProbeSnapshot | null>(null);
	const sourceDimensions = useMemo(() => {
		const video = isPreviewReady ? videoPlaybackRef.current?.video : null;
		return { width: video?.videoWidth || 1920, height: video?.videoHeight || 1080 };
	}, [isPreviewReady, videoPlaybackRef]);
	const desiredSourceDimensions = useMemo(
		() =>
			calculateMp4SourceDimensions(
				sourceDimensions.width,
				sourceDimensions.height,
				aspectRatio,
				cropRegion,
			),
		[sourceDimensions, aspectRatio, cropRegion],
	);
	const outputDimensions = useMemo(() => {
		const width = supportedSourceDimensions.encoderPath
			? supportedSourceDimensions.width
			: desiredSourceDimensions.width;
		const height = supportedSourceDimensions.encoderPath
			? supportedSourceDimensions.height
			: desiredSourceDimensions.height;
		return getOutputDimensionsPerQuality(width, height);
	}, [supportedSourceDimensions, desiredSourceDimensions]);
	/** Output sizes for another canvas shape, before the encoder probe runs for it. */
	const getMp4OutputDimensionsForAspectRatio = useCallback(
		(targetAspectRatio: AspectRatio) => {
			if (targetAspectRatio === aspectRatio) return outputDimensions;
			const { width, height } = calculateMp4SourceDimensions(
				sourceDimensions.width,
				sourceDimensions.height,
				targetAspectRatio,
				cropRegion,
			);
			return getOutputDimensionsPerQuality(width, height);
		},
		[aspectRatio, outputDimensions, sourceDimensions, cropRegion],
	);
	const ensureSupportedSourceDimensions = useCallback(
		async (frameRate: ExportMp4FrameRate) => {
			const result = await probeSupportedMp4Dimensions({
				width: desiredSourceDimensions.width,
				height: desiredSourceDimensions.height,
				frameRate,
				codec: DEFAULT_MP4_CODEC,
				getBitrate: getSourceQualityBitrate,
			});
			if (!result.encoderPath) {
				throw new Error(
					`Video encoding not supported on this system. Tried codec ${DEFAULT_MP4_CODEC} at ${frameRate} FPS up to ${desiredSourceDimensions.width}x${desiredSourceDimensions.height}.`,
				);
			}
			return result;
		},
		[desiredSourceDimensions],
	);

	useEffect(() => {
		let cancelled = false;
		const requestId = ++requestRef.current;
		const snapshot: Mp4SupportProbeSnapshot = {
			sourceWidth: sourceDimensions.width,
			sourceHeight: sourceDimensions.height,
			targetWidth: desiredSourceDimensions.width,
			targetHeight: desiredSourceDimensions.height,
			aspectRatio,
			frameRate: mp4FrameRate,
		};
		const shouldDebounce = shouldDebounceMp4SupportProbe(previousProbeRef.current, snapshot);
		previousProbeRef.current = snapshot;
		const fallback = { ...desiredSourceDimensions, capped: false, encoderPath: null };
		setSupportedSourceDimensions(fallback);
		const runProbe = () => {
			void ensureSupportedSourceDimensions(mp4FrameRate)
				.then((result) => {
					if (!cancelled && requestId === requestRef.current)
						setSupportedSourceDimensions(result);
				})
				.catch(() => {
					if (!cancelled && requestId === requestRef.current)
						setSupportedSourceDimensions(fallback);
				});
		};
		const timeoutId = shouldDebounce
			? window.setTimeout(runProbe, MP4_CROP_PROBE_DEBOUNCE_MS)
			: null;
		if (timeoutId === null) runProbe();
		return () => {
			cancelled = true;
			if (timeoutId !== null) window.clearTimeout(timeoutId);
		};
	}, [
		sourceDimensions,
		desiredSourceDimensions,
		aspectRatio,
		mp4FrameRate,
		ensureSupportedSourceDimensions,
	]);

	return useMemo(
		() => ({
			mp4OutputDimensions: outputDimensions,
			getMp4OutputDimensionsForAspectRatio,
			aspectRatio,
			setAspectRatio: onAspectRatioChange,
			supportedMp4SourceDimensions: supportedSourceDimensions,
			ensureSupportedMp4SourceDimensions: ensureSupportedSourceDimensions,
		}),
		[
			outputDimensions,
			getMp4OutputDimensionsForAspectRatio,
			aspectRatio,
			onAspectRatioChange,
			supportedSourceDimensions,
			ensureSupportedSourceDimensions,
		],
	);
}

/** The export output size as the editor root hands it to the export sheet. */
export type ExportDimensions = ReturnType<typeof useExportDimensions>;
