import { type RefObject, useCallback, useEffect, useMemo, useRef } from "react";
import { getDefaultExportRenderBackend } from "@/lib/exporter/backendPolicy";
import { FrameRenderer } from "@/lib/exporter/frameRenderer";
import { getLocalMediaCrossOrigin } from "@/lib/localMediaUrl";
import { resolveWebcamVideoUrl } from "@/lib/project/projectPersistence";
import { PROJECT_THUMBNAIL_HEIGHT, PROJECT_THUMBNAIL_WIDTH } from "@/lib/projectThumbnail";
import type { RenderTimeline } from "@/lib/scene/editTimeline";
import { getClipSourceStartMs } from "@/lib/scene/model/clips";
import { withCursorVisibility } from "@/lib/scene/sceneSettings";
import {
	useEditorAppearance,
	useEditorProject,
	useEditorRefs,
	useEffectiveShowCursor,
} from "../state/editorStore";
import type { AppearanceState } from "../state/useAppearanceState";
import type { ProjectState } from "../state/useProjectState";
import { findPreviewClipAtTimelineTime } from "../videoPlayback/clipPlayback";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";

type Input = {
	project: ProjectState;
	appearance: AppearanceState;
	videoPlaybackRef: RefObject<VideoPlaybackRef | null>;
	effectiveShowCursor: boolean;
	/**
	 * The timeline the export renders. It comes from hooks that run after this one, so the
	 * editor hands it over through a ref.
	 */
	renderTimelineRef: RefObject<RenderTimeline | null>;
};

type ProjectLibraryEntries = ProjectState["projectLibraryEntries"];

/** The library entries with a freshly rendered thumbnail for the project version it was made from. */
function withReadyThumbnail(
	entries: ProjectLibraryEntries,
	ready: { path: string; updatedAt: number; thumbnailPath: string },
): ProjectLibraryEntries {
	return entries.map((entry) =>
		entry.path === ready.path && entry.updatedAt === ready.updatedAt
			? { ...entry, thumbnailPath: ready.thumbnailPath }
			: entry,
	);
}

/** Loads `src` into `video` and seeks it to `seconds`; rejects after 10 s or on a load error. */
function loadVideoFrameAt(video: HTMLVideoElement, src: string, seconds: number): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		const timeout = window.setTimeout(
			() => finish(new Error("Thumbnail decode timed out")),
			10000,
		);
		const finish = (error?: Error) => {
			clearTimeout(timeout);
			video.onloadeddata = null;
			video.onseeked = null;
			video.onerror = null;
			error ? reject(error) : resolve();
		};
		video.onerror = () => finish(new Error("Thumbnail source unavailable"));
		video.onloadeddata = () => {
			if (seconds > 0) {
				video.onseeked = () => finish();
				video.currentTime = seconds;
			} else finish();
		};
		video.crossOrigin = getLocalMediaCrossOrigin(src) ?? null;
		video.src = src;
	});
}

/**
 * The preview video to render the thumbnail from (null until it has decoded a frame with a size)
 * and the preview's on-screen size, which the export renderer scales overlays against.
 */
function readThumbnailPreview(previewHandle: VideoPlaybackRef | null) {
	const video = previewHandle?.video ?? null;
	const previewWidth = previewHandle?.containerRef.current?.clientWidth || 1920;
	const previewHeight = previewHandle?.containerRef.current?.clientHeight || 1080;
	const hasFrame = video !== null && video.videoWidth > 0 && video.videoHeight > 0;
	return { previewVideo: hasFrame ? video : null, previewWidth, previewHeight };
}

export function useProjectLibraryController({
	project,
	appearance,
	videoPlaybackRef,
	effectiveShowCursor,
	renderTimelineRef,
}: Input) {
	const { setProjectLibraryEntries, setProjectLibraryLoading } = project;
	const { settings, resolvedWebcamVideoUrl } = appearance;
	const thumbnailUpdates = useRef(
		new Map<string, { thumbnailPath: string; updatedAt: number }>(),
	);
	const refreshProjectLibrary = useCallback(async () => {
		setProjectLibraryLoading(true);
		try {
			const result = await window.electronAPI.listProjectFiles();
			if (!result.success) {
				throw new Error(result.error || "Failed to load project library");
			}

			setProjectLibraryEntries(
				result.entries.map((entry) => {
					const ready = thumbnailUpdates.current.get(entry.path);
					return ready?.updatedAt === entry.updatedAt
						? { ...entry, thumbnailPath: ready.thumbnailPath }
						: entry;
				}),
			);
			const paths = new Set(result.entries.map((entry) => entry.path));
			for (const key of thumbnailUpdates.current.keys()) {
				if (!paths.has(key)) thumbnailUpdates.current.delete(key);
			}
		} catch (projectLibraryError) {
			console.warn("Unable to refresh project library:", projectLibraryError);
		} finally {
			setProjectLibraryLoading(false);
		}
	}, [setProjectLibraryEntries, setProjectLibraryLoading]);

	useEffect(
		() =>
			window.electronAPI.onProjectThumbnailReady((ready) => {
				thumbnailUpdates.current.set(ready.path, ready);
				setProjectLibraryEntries((entries) => withReadyThumbnail(entries, ready));
			}),
		[setProjectLibraryEntries],
	);

	const captureProjectThumbnail = useCallback(async () => {
		const { previewVideo, previewWidth, previewHeight } = readThumbnailPreview(
			videoPlaybackRef.current,
		);

		const targetWidth = PROJECT_THUMBNAIL_WIDTH;
		const targetHeight = PROJECT_THUMBNAIL_HEIGHT;

		const frameTimestampUs = 0;
		const timeline = renderTimelineRef.current;

		if (previewVideo && timeline) {
			let videoFrame: VideoFrame | null = null;
			let frameRenderer: FrameRenderer | null = null;
			const thumbnailVideo = document.createElement("video");

			try {
				const firstClip = findPreviewClipAtTimelineTime(0, timeline.clipRegions);
				const sourceSeconds = firstClip ? getClipSourceStartMs(firstClip) / 1000 : 0;
				thumbnailVideo.muted = true;
				thumbnailVideo.preload = "auto";
				await loadVideoFrameAt(
					thumbnailVideo,
					previewVideo.currentSrc || previewVideo.src,
					sourceSeconds,
				);
				const sourceTimestampUs = sourceSeconds * 1_000_000;
				if (findPreviewClipAtTimelineTime(frameTimestampUs / 1000, timeline.clipRegions)) {
					videoFrame = new VideoFrame(thumbnailVideo, { timestamp: sourceTimestampUs });
				}
				// Same renderer and settings as the MP4 export, so the thumbnail matches it.
				frameRenderer = new FrameRenderer({
					timelineEffects: true,
					width: targetWidth,
					height: targetHeight,
					preferredRenderBackend: getDefaultExportRenderBackend(),
					settings: withCursorVisibility(settings, effectiveShowCursor),
					timeline,
					webcamUrl: await resolveWebcamVideoUrl(
						settings.webcam.sourcePath,
						resolvedWebcamVideoUrl,
					),
					videoWidth: previewVideo.videoWidth,
					videoHeight: previewVideo.videoHeight,
					previewWidth,
					previewHeight,
				});
				await frameRenderer.initialize();
				await frameRenderer.renderFrame(
					videoFrame,
					sourceTimestampUs,
					sourceTimestampUs,
					undefined,
					frameTimestampUs,
				);
				return frameRenderer.getCanvas().toDataURL("image/png");
			} catch (thumbnailRenderError) {
				console.warn(
					"Unable to render thumbnail from composed frame:",
					thumbnailRenderError,
				);
			} finally {
				videoFrame?.close();
				frameRenderer?.destroy();
				thumbnailVideo.removeAttribute("src");
				thumbnailVideo.load();
			}
		}

		return null;
	}, [
		effectiveShowCursor,
		resolvedWebcamVideoUrl,
		settings,
		videoPlaybackRef,
		renderTimelineRef,
	]);

	return useMemo(
		() => ({ refreshProjectLibrary, captureProjectThumbnail }),
		[refreshProjectLibrary, captureProjectThumbnail],
	);
}

/** The project library and thumbnails for the open editor (reads the editor store). */
export function useEditorProjectLibrary(renderTimelineRef: RefObject<RenderTimeline | null>) {
	const { videoPlaybackRef } = useEditorRefs();
	return useProjectLibraryController({
		project: useEditorProject(),
		appearance: useEditorAppearance(),
		videoPlaybackRef,
		effectiveShowCursor: useEffectiveShowCursor(),
		renderTimelineRef,
	});
}

/** The library refresh and thumbnail capture the project controller uses. */
export type ProjectLibrary = ReturnType<typeof useProjectLibraryController>;
