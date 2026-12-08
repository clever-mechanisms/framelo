import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { normalizeLoadedProjectEditor } from "@/lib/project/projectPersistence";
import type { FrameTimeline } from "@/lib/scene/editTimeline";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { SpeedRegion } from "@/lib/scene/model/speed";
import { foldLegacySpeedRegions } from "@/lib/scene/model/speedMigration";
import { sceneSettingsFromProjectFields } from "@/lib/scene/sceneProjectFields";
import type { ProjectPreviewData } from "@/types/projectPreview";
import VideoPlayback from "../VideoPlayback";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";

const ignore = () => undefined;
/** The saved clips, or one clip over the whole video (seconds) for a project without any. */
function previewClips(
	clipRegions: ClipRegion[],
	speedRegions: SpeedRegion[],
	duration: number,
): ClipRegion[] {
	if (clipRegions.length) return clipRegions;
	if (duration > 0) {
		const single: ClipRegion[] = [
			{ id: "hover-preview", startMs: 0, endMs: duration * 1000, sourceStartMs: 0, speed: 1 },
		];
		if (speedRegions.length === 0) return single;
		return foldLegacySpeedRegions(
			{ zoomRegions: [], annotationRegions: [], audioRegions: [] },
			single,
			speedRegions,
		).clipRegions;
	}
	return [];
}
/** One muted five-second pass through the saved timeline using the editor renderer. */
export function ProjectHoverPreview({
	data,
	onFinish,
}: {
	data: ProjectPreviewData;
	onFinish: () => void;
}) {
	// Opened exactly as the editor opens the project, so the preview matches it.
	const editor = useMemo(() => normalizeLoadedProjectEditor(data.project), [data]);
	const settings = useMemo(() => sceneSettingsFromProjectFields(editor), [editor]);
	const playback = useRef<VideoPlaybackRef>(null);
	const started = useRef(false);
	const [time, setTime] = useState(0);
	const [playing, setPlaying] = useState(false);
	const [duration, setDuration] = useState(0);
	const [telemetry, setTelemetry] = useState<CursorTelemetryPoint[]>([]);
	const clips = useMemo(
		() => previewClips(editor.clipRegions, editor.speedRegions, duration),
		[editor.clipRegions, editor.speedRegions, duration],
	);
	const timeline = useMemo<FrameTimeline>(
		() => ({
			clipRegions: clips,
			zoomRegions: editor.zoomRegions,
			annotationRegions: editor.annotationRegions,
			autoCaptions: editor.autoCaptions,
			autoCaptionSettings: editor.autoCaptionSettings,
			cursorTelemetry: telemetry,
			keystrokeOverlay: null,
		}),
		[editor, clips, telemetry],
	);
	useEffect(() => {
		let active = true;
		void window.electronAPI
			.getCursorTelemetry(data.project.videoPath)
			.then((result) => {
				if (active && result.success) setTelemetry(result.samples);
			})
			.catch(ignore);
		return () => {
			active = false;
		};
	}, [data.project.videoPath]);
	const updateTime = useCallback(
		(seconds: number) => {
			if (seconds >= 5) {
				playback.current?.pause();
				onFinish();
			} else setTime(seconds);
		},
		[onFinish],
	);
	const updatePlaying = useCallback(
		(value: boolean) => {
			setPlaying(value);
			if (value) started.current = true;
			else if (started.current) onFinish();
		},
		[onFinish],
	);
	useEffect(() => {
		// A stalled decoder or unavailable GPU must leave the static thumbnail usable.
		const timeout = window.setTimeout(onFinish, 15000);
		const stopWhenHidden = () => {
			if (document.hidden) onFinish();
		};
		document.addEventListener("visibilitychange", stopWhenHidden);
		return () => {
			clearTimeout(timeout);
			document.removeEventListener("visibilitychange", stopWhenHidden);
			playback.current?.pause();
		};
	}, [onFinish]);
	return (
		<div
			data-project-hover-preview
			className={`pointer-events-none absolute inset-0 overflow-hidden rounded-xl ${playing ? "opacity-100" : "opacity-0"}`}
			aria-hidden="true"
		>
			<VideoPlayback
				settings={settings}
				timeline={timeline}
				autoPlay
				aspectRatio="4:3"
				ref={playback}
				videoPath={data.videoUrl}
				webcamVideoPath={data.webcamUrl}
				currentTime={time}
				isPlaying={playing}
				volume={0}
				selectedZoomId={null}
				onSelectZoom={ignore}
				onZoomFocusChange={ignore}
				onDurationChange={setDuration}
				onTimeUpdate={updateTime}
				onPlayStateChange={updatePlaying}
				onError={onFinish}
			/>
		</div>
	);
}
