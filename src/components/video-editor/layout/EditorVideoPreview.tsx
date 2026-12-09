import {
	type ComponentProps,
	type Dispatch,
	type RefObject,
	type SetStateAction,
	useMemo,
} from "react";
import type { RenderTimeline } from "@/lib/scene/editTimeline";
import { withCursorVisibility } from "@/lib/scene/sceneSettings";
import type { AspectRatio } from "@/utils/aspectRatioUtils";
import { usePreviewAudioAtPlayhead } from "../audio/usePreviewAudioAtPlayhead";
import type { EditorAudio } from "../audio/useVideoEditorAudio";
import type { AppearanceState } from "../state/useAppearanceState";
import type { TimelineState } from "../state/useTimelineState";
import { selectedIdOf } from "../timeline/core/timelineSelection";
import VideoPlayback from "../VideoPlayback";
import {
	createPlaybackTimeThrottle,
	editorPlayheadChannel,
} from "../videoPlayback/playbackTimeThrottle";
import { editorPlayheadStore, usePlayheadTime } from "../videoPlayback/playheadStore";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";

type PlaybackProps = ComponentProps<typeof VideoPlayback>;
type Handlers = Pick<
	PlaybackProps,
	| "onSelectZoom"
	| "onZoomFocusChange"
	| "onZoomScaleChange"
	| "onBeginZoomEditBatch"
	| "onEditAutoCaption"
	| "onSelectAnnotation"
	| "onAnnotationPositionChange"
	| "onAnnotationSizeChange"
>;

type Props = {
	videoPath: string | null;
	previewVersion: number;
	aspectRatio: AspectRatio;
	playbackRef: RefObject<VideoPlaybackRef | null>;
	isPlaying: boolean;
	duration: number;
	previewVolume: number;
	suspendRendering: boolean;
	appearance: AppearanceState;
	/** The selection and the source-audio refresh key; the preview draws `renderTimeline`. */
	timeline: TimelineState;
	renderTimeline: RenderTimeline;
	audio: EditorAudio;
	effectiveShowCursor: boolean;
	setDuration: Dispatch<SetStateAction<number>>;
	setIsPreviewReady: Dispatch<SetStateAction<boolean>>;
	setIsPlaying: Dispatch<SetStateAction<boolean>>;
	setError: (message: string | null) => void;
	handlers: Handlers;
};

export function EditorVideoPreview({
	videoPath,
	previewVersion,
	aspectRatio,
	playbackRef,
	isPlaying,
	duration,
	previewVolume,
	suspendRendering,
	appearance,
	timeline,
	renderTimeline,
	audio,
	effectiveShowCursor,
	setDuration,
	setIsPreviewReady,
	setIsPlaying,
	setError,
	handlers,
}: Props) {
	// Playback reports time every frame. The timeline playhead follows the per-frame
	// channel; everything else reads the ~20 Hz committed time from the playhead store,
	// which re-renders only its subscribers (this preview subtree among them).
	const playbackTime = useMemo(
		() =>
			createPlaybackTimeThrottle({
				commitTime: editorPlayheadStore.setTime,
				commitPlaying: setIsPlaying,
				onFrame: editorPlayheadChannel.publish,
			}),
		[setIsPlaying],
	);
	const currentTime = usePlayheadTime();
	// One settings object for the preview; its groups keep their identity between edits.
	const settings = useMemo(
		() => withCursorVisibility(appearance.settings, effectiveShowCursor),
		[appearance.settings, effectiveShowCursor],
	);
	const { isCurrentClipMuted, embeddedSourcePreviewGain } = usePreviewAudioAtPlayhead({
		timelineTime: currentTime,
		isPlaying,
		previewVolume,
		duration,
		clipRegions: renderTimeline.clipRegions,
		audioRegions: renderTimeline.audioRegions,
		sourceAudioFallbackRefreshKey: timeline.sourceAudioFallbackRefreshKey,
		audio,
	});
	return (
		<VideoPlayback
			timeline={renderTimeline}
			key={`${videoPath || "no-video"}:${previewVersion}:inline`}
			aspectRatio={aspectRatio}
			ref={playbackRef}
			videoPath={videoPath || ""}
			onDurationChange={setDuration}
			onPreviewReadyChange={setIsPreviewReady}
			onTimeUpdate={playbackTime.onTimeUpdate}
			currentTime={currentTime}
			onPlayStateChange={playbackTime.onPlayStateChange}
			onError={setError}
			settings={settings}
			selectedZoomId={selectedIdOf(timeline.selection, "zoom")}
			isPlaying={isPlaying}
			webcamVideoPath={settings.webcam.sourcePath ? appearance.resolvedWebcamVideoUrl : null}
			selectedAnnotationId={selectedIdOf(timeline.selection, "annotation")}
			volume={
				audio.shouldMutePreviewVideo || isCurrentClipMuted
					? 0
					: Math.max(0, Math.min(1, previewVolume * embeddedSourcePreviewGain))
			}
			suspendRendering={suspendRendering}
			{...handlers}
		/>
	);
}
