import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { KeystrokeOverlayCanvasHandle } from "./KeystrokeOverlayCanvas";
import { PreviewSceneEngine } from "./PreviewSceneEngine";
import type { PreviewSceneInputs } from "./previewSceneInputs";

// React → PreviewSceneEngine: the engine, the DOM elements it reads, and each commit's props.

/** The preview's scene engine, created once; `usePreviewEngineInputs` hands it the props. */
export function usePreviewSceneEngine() {
	const [engine] = useState(() => new PreviewSceneEngine());
	return engine;
}

/** The preview's DOM elements the engine reads, and engine callbacks for event props. */
export function usePreviewElements(engine: PreviewSceneEngine) {
	const videoRef = useRef<HTMLVideoElement | null>(null);
	const containerRef = useRef<HTMLDivElement | null>(null);
	const overlayRef = useRef<HTMLDivElement | null>(null);
	const keystrokeCanvasRef = useRef<KeystrokeOverlayCanvasHandle | null>(null);
	const attachVideo = useCallback(
		(video: HTMLVideoElement | null) => {
			// VideoSource.destroy() clears the media URL, so only destroy it when
			// React detaches the element, never during a layout effect cleanup.
			engine.videoSource.setVideo(video);
			engine.video = video;
			videoRef.current = video;
		},
		[engine],
	);
	const attachSpotlightLayer = useCallback(
		(layer: HTMLDivElement | null) => {
			engine.spotlightLayer = layer;
		},
		[engine],
	);
	const wake = useCallback(() => engine.wake(), [engine]);
	const pausePlayback = useCallback(() => engine.transport?.pause(), [engine]);
	return {
		videoRef,
		containerRef,
		overlayRef,
		keystrokeCanvasRef,
		attachVideo,
		attachSpotlightLayer,
		wake,
		pausePlayback,
	};
}

/**
 * Hands every commit's props to the engine, which reacts to what changed. A layout effect, so
 * the ticker never composes a frame from the previous commit's edit.
 */
export function usePreviewEngineInputs(engine: PreviewSceneEngine, inputs: PreviewSceneInputs) {
	useLayoutEffect(() => {
		engine.setInputs(inputs);
	});
}
