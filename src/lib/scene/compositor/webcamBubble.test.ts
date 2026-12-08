import { describe, expect, it } from "vitest";
import {
	DEFAULT_WEBCAM_OVERLAY,
	DEFAULT_WEBCAM_REACT_TO_ZOOM,
	DEFAULT_WEBCAM_ROUNDNESS,
	DEFAULT_WEBCAM_SIZE,
	type WebcamOverlaySettings,
} from "@/lib/scene/model/webcam";
import {
	getCropMatchedWebcamHeightPercent,
	getWebcamCornerRadiusPx,
	getWebcamOverlayDimensionsPx,
	getWebcamOverlayPosition,
	scaleWebcamOverlayPixels,
} from "@/lib/scene/webcam/webcamOverlay";
import {
	createWebcamBubbleBox,
	getWebcamBubbleHeightPercent,
	layoutWebcamBubble,
	type WebcamBubbleBox,
} from "./webcamBubble";

/*
 * Frozen copies of the two layouts this module replaced (main f76cc16a): the preview's
 * applyWebcamBubbleLayout and the export renderer's updateWebcamOverlay.
 */
function legacyPreviewLayout(
	webcam: WebcamOverlaySettings,
	sourceWidth: number | undefined,
	sourceHeight: number | undefined,
	overlayWidth: number,
	overlayHeight: number,
	zoomScale: number,
): WebcamBubbleBox {
	const webcamMargin = webcam?.margin ?? 24;
	const webcamWidth = webcam?.width ?? webcam?.size ?? DEFAULT_WEBCAM_SIZE;
	const rawWebcamHeight = webcam?.height ?? webcam?.size ?? DEFAULT_WEBCAM_SIZE;
	const webcamReactToZoom = webcam?.reactToZoom ?? DEFAULT_WEBCAM_REACT_TO_ZOOM;
	const webcamPositionPreset = webcam?.positionPreset ?? webcam?.corner ?? "bottom-right";
	const webcamPositionX = webcam?.positionX ?? 1;
	const webcamPositionY = webcam?.positionY ?? 1;
	const webcamCorner = webcam?.corner ?? "bottom-right";
	const webcamRoundness = webcam?.roundness ?? DEFAULT_WEBCAM_ROUNDNESS;
	const webcamHeight = getCropMatchedWebcamHeightPercent(
		webcamWidth,
		rawWebcamHeight,
		sourceWidth,
		sourceHeight,
		webcam?.cropRegion,
	);
	const scaledMargin = scaleWebcamOverlayPixels(webcamMargin, overlayWidth);
	const scaledDimensions = getWebcamOverlayDimensionsPx({
		containerWidth: overlayWidth,
		containerHeight: overlayHeight,
		widthPercent: webcamWidth,
		heightPercent: webcamHeight,
		margin: scaledMargin,
		zoomScale,
		reactToZoom: webcamReactToZoom,
	});
	const scaledRadius = getWebcamCornerRadiusPx(
		webcamRoundness,
		scaledDimensions.width,
		scaledDimensions.height,
	);
	const { x, y } = getWebcamOverlayPosition({
		containerWidth: overlayWidth,
		containerHeight: overlayHeight,
		width: scaledDimensions.width,
		height: scaledDimensions.height,
		margin: scaledMargin,
		positionPreset: webcamPositionPreset,
		positionX: webcamPositionX,
		positionY: webcamPositionY,
		legacyCorner: webcamCorner,
	});
	return { x, y, ...scaledDimensions, radius: scaledRadius };
}

function legacyExportLayout(
	webcam: WebcamOverlaySettings,
	aspectSourceWidth: number,
	aspectSourceHeight: number,
	width: number,
	height: number,
	appliedScale: number,
): WebcamBubbleBox {
	const margin = scaleWebcamOverlayPixels(webcam.margin ?? 24, width);
	const widthPercent = webcam.width ?? webcam.size ?? 50;
	const heightPercent = getCropMatchedWebcamHeightPercent(
		widthPercent,
		webcam.height ?? webcam.size ?? 50,
		aspectSourceWidth,
		aspectSourceHeight,
		webcam.cropRegion,
	);
	const dimensions = getWebcamOverlayDimensionsPx({
		containerWidth: width,
		containerHeight: height,
		widthPercent,
		heightPercent,
		margin,
		zoomScale: appliedScale || 1,
		reactToZoom: webcam.reactToZoom ?? true,
	});
	const position = getWebcamOverlayPosition({
		containerWidth: width,
		containerHeight: height,
		width: dimensions.width,
		height: dimensions.height,
		margin,
		positionPreset: webcam.positionPreset ?? webcam.corner,
		positionX: webcam.positionX ?? 1,
		positionY: webcam.positionY ?? 1,
		legacyCorner: webcam.corner,
	});
	const radius = getWebcamCornerRadiusPx(
		webcam.roundness ?? DEFAULT_WEBCAM_ROUNDNESS,
		dimensions.width,
		dimensions.height,
	);
	return { x: position.x, y: position.y, ...dimensions, radius };
}

const WEBCAMS: WebcamOverlaySettings[] = [
	DEFAULT_WEBCAM_OVERLAY,
	{ ...DEFAULT_WEBCAM_OVERLAY, positionPreset: "top-left", corner: "top-left", roundness: 0 },
	{
		...DEFAULT_WEBCAM_OVERLAY,
		positionPreset: "custom",
		positionX: 0.3,
		positionY: 0.8,
		width: 35,
		height: 20,
		margin: 60,
		reactToZoom: false,
	},
	{
		...DEFAULT_WEBCAM_OVERLAY,
		width: 30,
		height: 30,
		cropRegion: { x: 0.2, y: 0.1, width: 0.5, height: 0.8 },
		roundness: 100,
	},
	{ ...DEFAULT_WEBCAM_OVERLAY, width: 100, height: 100, margin: 0 },
];
const VIEWPORTS = [
	[2560, 1440],
	[1920, 1080],
	[961.5, 540.84],
	[540, 960],
] as const;
const SOURCES = [
	[1280, 720],
	[1080, 1920],
	[0, 0],
] as const;
const ZOOMS = [1, 1.37, 2.5, 0];

describe("layoutWebcamBubble", () => {
	it("lays the bubble out exactly as the preview and the export renderer did", () => {
		const box = createWebcamBubbleBox();
		for (const webcam of WEBCAMS) {
			for (const [viewportWidth, viewportHeight] of VIEWPORTS) {
				for (const [sourceWidth, sourceHeight] of SOURCES) {
					for (const zoom of ZOOMS) {
						const heightPercent = getWebcamBubbleHeightPercent(
							webcam,
							sourceWidth,
							sourceHeight,
						);
						// The preview passes the zoom through; export falls back to 1 for 0.
						layoutWebcamBubble(
							webcam,
							heightPercent,
							viewportWidth,
							viewportHeight,
							zoom,
							box,
						);
						expect(box).toEqual(
							legacyPreviewLayout(
								webcam,
								sourceWidth,
								sourceHeight,
								viewportWidth,
								viewportHeight,
								zoom,
							),
						);

						layoutWebcamBubble(
							webcam,
							heightPercent,
							viewportWidth,
							viewportHeight,
							zoom || 1,
							box,
						);
						expect(box).toEqual(
							legacyExportLayout(
								webcam,
								sourceWidth,
								sourceHeight,
								viewportWidth,
								viewportHeight,
								zoom,
							),
						);
					}
				}
			}
		}
	});

	it("matches an unknown source size like the preview before the webcam loads", () => {
		const webcam = WEBCAMS[3];
		const box = layoutWebcamBubble(
			webcam,
			getWebcamBubbleHeightPercent(webcam, undefined, undefined),
			1920,
			1080,
			1,
			createWebcamBubbleBox(),
		);
		expect(box).toEqual(legacyPreviewLayout(webcam, undefined, undefined, 1920, 1080, 1));
	});
});
