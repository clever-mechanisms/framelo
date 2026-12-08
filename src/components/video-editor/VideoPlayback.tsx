import type React from "react";
import { forwardRef, type Ref, useImperativeHandle } from "react";
import type { CaptionEditTarget } from "@/lib/scene/captions/captionEditing";
import type { FrameTimeline } from "@/lib/scene/editTimeline";
import { getDeviceFrameShadowIntensity } from "@/lib/scene/frame/deviceFrame";
import { getSceneEffectMetrics } from "@/lib/scene/frame/sceneEffects";
import { mapTimelineTimeToSourceTime } from "@/lib/scene/model/clips";
import type { ZoomFocus } from "@/lib/scene/model/zoom";
import type { SceneSettings } from "@/lib/scene/sceneSettings";
import { type AspectRatio, formatAspectRatioForCSS } from "@/utils/aspectRatioUtils";
import {
	type PreviewAnnotationCallbacks,
	PreviewAnnotationLayer,
} from "./annotations/PreviewAnnotationLayer";
import { findPreviewClipAtTimelineTime } from "./videoPlayback/clipPlayback";
import { useCaptionEditSession } from "./videoPlayback/PreviewCaptionEditor";
import {
	usePreviewFocusHandle,
	usePreviewFocusOverlaySync,
} from "./videoPlayback/PreviewFocusHandle";
import { PreviewBackground } from "./videoPlayback/PreviewLayers";
import { PreviewOverlay } from "./videoPlayback/PreviewOverlay";
import type { PreviewSceneEngine } from "./videoPlayback/PreviewSceneEngine";
import { PreviewSourceVideo } from "./videoPlayback/PreviewSourceVideo";
import { getSourceAspectRatio } from "./videoPlayback/previewMedia";
import { usePreviewBackground } from "./videoPlayback/usePreviewBackground";
import {
	useFirstFrameGate,
	usePreviewMount,
	usePreviewOverlayState,
	usePreviewRenderer,
} from "./videoPlayback/usePreviewRenderer";
import {
	usePreviewElements,
	usePreviewEngineInputs,
	usePreviewSceneEngine,
} from "./videoPlayback/usePreviewSceneEngine";
import { usePreviewVideoReady } from "./videoPlayback/usePreviewVideoReady";
import { usePreviewWebcamLayout, usePreviewWebcamSync } from "./videoPlayback/usePreviewWebcam";
import type { VideoPlaybackRef } from "./videoPlayback/videoPlaybackRef";

// The editor preview: a Pixi canvas driven by PreviewSceneEngine, with DOM layers around
// it (wallpaper, webcam bubble, captions, annotations, keystrokes, zoom focus handle).

interface VideoPlaybackProps extends PreviewAnnotationCallbacks {
	autoPlay?: boolean;
	/**
	 * What the scene shows when: the regions, captions, cursor and keystrokes. Its lists keep
	 * their identity between unrelated edits, so the effects keyed on one skip the others.
	 */
	timeline: FrameTimeline;
	videoPath: string;
	onDurationChange: (duration: number) => void;
	onPreviewReadyChange?: (ready: boolean) => void;
	onTimeUpdate: (time: number) => void;
	currentTime: number;
	onPlayStateChange: (playing: boolean) => void;
	onError: (error: string) => void;
	/** Everything about how the scene looks (cursor visibility included). */
	settings: SceneSettings;
	selectedZoomId: string | null;
	onSelectZoom: (id: string | null) => void;
	onZoomFocusChange: (id: string, focus: ZoomFocus) => void;
	onZoomScaleChange?: (id: string, scale: number, focus?: ZoomFocus) => void;
	isPlaying: boolean;
	webcamVideoPath?: string | null;
	aspectRatio: AspectRatio;
	onEditAutoCaption?: (target: CaptionEditTarget, text: string) => void;
	volume?: number;
	suspendRendering?: boolean;
}

/** The playback handle the editor drives the preview through. */
function usePreviewHandle(
	ref: Ref<VideoPlaybackRef>,
	engine: PreviewSceneEngine,
	videoRef: React.RefObject<HTMLVideoElement | null>,
	containerRef: React.RefObject<HTMLDivElement | null>,
	cancelCaptionEdit: () => void,
) {
	useImperativeHandle(ref, () => ({
		get isPlaying() {
			return engine.transport?.isPlaying ?? false;
		},
		seekTimeline: (time) => engine.transport?.seek(time),
		video: videoRef.current,
		app: engine.app,
		videoSprite: engine.compositor?.videoSprite ?? null,
		videoContainer: engine.compositor?.videoContainer ?? null,
		containerRef,
		play: async () => {
			await engine.transport?.play();
		},
		pause: () => {
			engine.transport?.pause();
		},
		cancelCaptionEdit,
	}));
}

/** Background blur and recording shadow for the frame style at this viewport width. */
function getPreviewSceneEffects(frame: SceneSettings["frame"], viewportWidth: number) {
	return getSceneEffectMetrics({
		viewportWidth,
		backgroundBlur: frame.backgroundBlur,
		shadowIntensity:
			frame.shadowIntensity > 0
				? getDeviceFrameShadowIntensity(frame.shadowIntensity, frame.deviceFrame)
				: 0,
		shadowDetail: frame.shadow,
	});
}

const VideoPlayback = forwardRef<VideoPlaybackRef, VideoPlaybackProps>(
	(
		{
			videoPath,
			autoPlay = false,
			onDurationChange,
			onPreviewReadyChange,
			onTimeUpdate,
			currentTime: timelineTime,
			timeline,
			onPlayStateChange,
			onError,
			settings,
			selectedZoomId,
			onSelectZoom,
			onZoomFocusChange,
			onZoomScaleChange,
			isPlaying,
			webcamVideoPath,
			aspectRatio,
			onEditAutoCaption,
			selectedAnnotationId,
			onSelectAnnotation,
			onAnnotationPositionChange,
			onAnnotationSizeChange,
			volume = 1,
			suspendRendering = false,
		},
		ref,
	) => {
		const { frame, webcam } = settings;
		const { clipRegions, zoomRegions, annotationRegions } = timeline;
		const engine = usePreviewSceneEngine();
		const currentTime = mapTimelineTimeToSourceTime(timelineTime * 1000, clipRegions) / 1000;
		const isGap = !findPreviewClipAtTimelineTime(timelineTime * 1000, clipRegions);
		const { videoRef, containerRef, overlayRef, keystrokeCanvasRef, ...elements } =
			usePreviewElements(engine);
		const videoReady = usePreviewVideoReady(videoRef, videoPath);
		const firstFrameOpened = useFirstFrameGate(videoReady);
		const overlay = usePreviewOverlayState(engine, keystrokeCanvasRef);
		const mount = usePreviewMount(engine, containerRef, firstFrameOpened, onError);
		const { pixiReady } = mount;
		const ready = pixiReady && videoReady;
		const background = usePreviewBackground(frame.wallpaper, timelineTime, isPlaying);
		const webcamLayout = usePreviewWebcamLayout(engine, webcam, webcamVideoPath, overlayRef);
		const focus = usePreviewFocusHandle(engine, overlayRef, {
			zoomRegions,
			selectedZoomId,
			onSelectZoom,
			onZoomFocusChange,
			onZoomScaleChange,
		});
		const captionEdit = useCaptionEditSession(onEditAutoCaption, elements.pausePlayback);
		const layoutWebcamBubble = webcamLayout.applyWebcamBubbleLayout;
		const updateFocusOverlay = focus.updateOverlayForRegion;
		usePreviewEngineInputs(engine, {
			settings,
			timeline,
			timelineTime,
			sourceTime: currentTime,
			isPlaying,
			selectedZoomId,
			volume,
			suspended: suspendRendering,
			pixiReady,
			videoReady,
			videoPath,
			cursorOverlayGeneration: mount.cursorOverlayGeneration,
			onError,
			updateFocusOverlay,
			layoutWebcamBubble,
			backgroundVideo: background.videoRef,
			webcamVideo: webcamLayout.videoRef,
		});
		usePreviewHandle(ref, engine, videoRef, containerRef, captionEdit.cancel);
		usePreviewFocusOverlaySync(overlayRef, {
			ready,
			selectedZoom: focus.selectedZoom,
			isPlaying,
			updateOverlayForRegion: updateFocusOverlay,
		});
		const webcamMedia = usePreviewWebcamSync(engine, {
			webcam,
			webcamVideoPath,
			webcamLayout,
			ready,
			timelineTime,
			clipRegions,
			isPlaying,
		});
		usePreviewRenderer(engine, {
			pixiReady,
			videoReady,
			autoPlay,
			onPreviewReadyChange,
			onTimeUpdate,
			onPlayStateChange,
		});

		const sceneEffects = getPreviewSceneEffects(frame, overlay.previewViewportWidth);
		const sceneVisibility = isGap ? "hidden" : "visible";
		const sourceAspectRatio = getSourceAspectRatio(
			engine.lockedVideoDimensions,
			videoRef.current,
			settings.crop,
		);

		return (
			<div
				className="relative overflow-hidden"
				style={{
					width: "100%",
					aspectRatio: formatAspectRatioForCSS(aspectRatio, sourceAspectRatio),
					borderRadius: 0,
					clipPath: "none",
				}}
			>
				<PreviewBackground
					wallpaperUrl={background.wallpaperUrl}
					wallpaperKind={background.wallpaperKind}
					blurPx={sceneEffects.backgroundBlurPx}
					overscanPx={sceneEffects.backgroundOverscanPx}
					videoRef={background.videoRef}
				/>
				<div
					ref={containerRef}
					className="absolute inset-0"
					style={{
						filter: sceneEffects.shadowFilter,
						visibility: sceneVisibility,
					}}
				/>
				{/* Only render overlay after PIXI and video are fully initialized */}
				{ready && (
					<PreviewOverlay
						overlayRef={overlayRef}
						visibility={sceneVisibility}
						isGap={isGap}
						sourceTime={currentTime}
						focus={focus}
						webcam={webcam}
						webcamVideoPath={webcamVideoPath}
						webcamLayout={webcamLayout}
						webcamMedia={webcamMedia}
						spotlightLayerRef={elements.attachSpotlightLayer}
						captions={timeline.autoCaptions}
						captionSettings={timeline.autoCaptionSettings}
						captionsEditable={Boolean(onEditAutoCaption)}
						captionEdit={captionEdit}
						renderAnnotations={(layout) => (
							<PreviewAnnotationLayer
								annotations={annotationRegions}
								timelineTime={timelineTime}
								isPlaying={isPlaying}
								selectedAnnotationId={selectedAnnotationId}
								onSelectAnnotation={onSelectAnnotation}
								onPositionChange={onAnnotationPositionChange}
								onSizeChange={onAnnotationSizeChange}
								{...layout}
							/>
						)}
						overlayState={overlay}
						keystrokeOverlayData={timeline.keystrokeOverlay}
						keystrokeCanvasRef={keystrokeCanvasRef}
					/>
				)}
				<PreviewSourceVideo
					engine={engine}
					videoPath={videoPath}
					videoRef={elements.attachVideo}
					visibility={sceneVisibility}
					sourceTime={currentTime}
					onWake={elements.wake}
					onDurationChange={onDurationChange}
					onError={onError}
				/>
			</div>
		);
	},
);

VideoPlayback.displayName = "VideoPlayback";

export default VideoPlayback;
