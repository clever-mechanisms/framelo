import type { ReactNode, RefObject } from "react";
import type { KeystrokeOverlayData } from "@/lib/keystrokeOverlay";
import type { AutoCaptionSettings, CaptionCue } from "@/lib/scene/model/captions";
import type { WebcamSettings } from "@/lib/scene/sceneSettings";
import {
	KeystrokeOverlayCanvas,
	type KeystrokeOverlayCanvasHandle,
} from "./KeystrokeOverlayCanvas";
import { PreviewCaptionEditor, type useCaptionEditSession } from "./PreviewCaptionEditor";
import { PreviewFocusIndicator, type usePreviewFocusHandle } from "./PreviewFocusHandle";
import { PreviewWebcamBubble } from "./PreviewLayers";
import type { usePreviewOverlayState } from "./usePreviewRenderer";
import type { usePreviewWebcamLayout, usePreviewWebcamSync } from "./usePreviewWebcam";

export interface PreviewOverlayAnnotationLayout {
	sceneTransform: { scale: number; x: number; y: number };
	recordingRect: { x: number; y: number; width: number; height: number };
	overlayWidth: number | undefined;
	overlayHeight: number | undefined;
}

/**
 * The DOM layers above the Pixi canvas: zoom focus handle, webcam bubble, spotlight,
 * caption, annotations and keystrokes. The overlay takes the focus drags.
 */
export function PreviewOverlay({
	overlayRef,
	visibility,
	isGap,
	sourceTime,
	focus,
	webcam,
	webcamVideoPath,
	webcamLayout,
	webcamMedia,
	spotlightLayerRef,
	captions,
	captionSettings,
	captionsEditable,
	captionEdit,
	renderAnnotations,
	overlayState,
	keystrokeOverlayData,
	keystrokeCanvasRef,
}: {
	overlayRef: RefObject<HTMLDivElement | null>;
	visibility: "hidden" | "visible";
	/** The playhead is in an empty timeline gap. */
	isGap: boolean;
	/** Source time in seconds. */
	sourceTime: number;
	focus: ReturnType<typeof usePreviewFocusHandle>;
	webcam: WebcamSettings;
	webcamVideoPath: string | null | undefined;
	webcamLayout: ReturnType<typeof usePreviewWebcamLayout>;
	webcamMedia: ReturnType<typeof usePreviewWebcamSync>;
	spotlightLayerRef: (layer: HTMLDivElement | null) => void;
	captions: CaptionCue[];
	captionSettings: AutoCaptionSettings | undefined;
	captionsEditable: boolean;
	captionEdit: ReturnType<typeof useCaptionEditSession>;
	renderAnnotations?: (layout: PreviewOverlayAnnotationLayout) => ReactNode;
	overlayState: ReturnType<typeof usePreviewOverlayState>;
	keystrokeOverlayData: KeystrokeOverlayData | null;
	keystrokeCanvasRef: RefObject<KeystrokeOverlayCanvasHandle | null>;
}) {
	// DOM overlays are sized from the overlay element as it was last laid out.
	const overlayWidth = overlayRef.current?.clientWidth;
	const overlayHeight = overlayRef.current?.clientHeight;
	return (
		<div
			ref={overlayRef}
			data-preview-overlay
			className="absolute inset-0 select-none"
			style={{
				pointerEvents: "none",
				visibility,
			}}
			{...focus.pointerHandlers}
		>
			<PreviewFocusIndicator indicatorRef={focus.focusIndicatorRef} />
			<PreviewWebcamBubble
				webcam={webcam}
				videoPath={webcamVideoPath}
				sourceTime={sourceTime}
				isGap={isGap}
				mediaReady={webcamMedia.mediaReady}
				contentStyle={webcamLayout.contentStyle}
				bubbleRef={webcamLayout.bubbleRef}
				bubbleInnerRef={webcamLayout.bubbleInnerRef}
				videoRef={webcamLayout.videoRef}
				onMediaReady={webcamMedia.handleMediaReady}
			/>
			<div
				ref={spotlightLayerRef}
				data-spotlight-layer
				className="absolute inset-0 overflow-hidden"
				style={{ pointerEvents: "none" }}
			/>
			<PreviewCaptionEditor
				hidden={isGap}
				overlayRef={overlayRef}
				overlayWidth={overlayWidth}
				captions={captions}
				settings={captionSettings}
				sourceTime={sourceTime}
				editable={captionsEditable}
				session={captionEdit.session}
				onBeginEdit={captionEdit.begin}
				onCommitEdit={captionEdit.commit}
				onCancelEdit={captionEdit.cancel}
				onDraftChange={captionEdit.updateDraft}
			/>
			{renderAnnotations?.({
				sceneTransform: overlayState.sceneTransform,
				recordingRect: overlayState.recordingRect,
				overlayWidth,
				overlayHeight,
			})}
			{keystrokeOverlayData ? (
				<KeystrokeOverlayCanvas
					ref={keystrokeCanvasRef}
					overlay={keystrokeOverlayData}
					autoCaptions={captions}
					autoCaptionSettings={captionSettings}
					getTimes={overlayState.getKeystrokeTimes}
				/>
			) : null}
		</div>
	);
}
