import { type RefObject, useCallback, useEffect, useState } from "react";
import type { SceneMaskRect } from "@/lib/scene/compositor/SceneCompositor";
import { preloadCursorAssets } from "@/lib/scene/cursor/cursorAssets";
import type { KeystrokeOverlayCanvasHandle } from "./KeystrokeOverlayCanvas";
import type { PreviewSceneEngine } from "./PreviewSceneEngine";

// The preview renderer's lifecycle in React: the Pixi mount, the video transport and the
// ticker, plus the DOM overlay state the composed frames feed.

/** Loads cursor assets even when the preview video never becomes ready. */
const CURSOR_ASSET_PRELOAD_FALLBACK_MS = 2_000;

type SceneTransformState = {
	scale: number;
	x: number;
	y: number;
};

type AnnotationRecordingRect = {
	x: number;
	y: number;
	width: number;
	height: number;
};

/**
 * Opens once the first frame can be shown. Cursor rasterization is main-thread work that
 * delays the media loader, which also runs there.
 */
export function useFirstFrameGate(videoReady: boolean) {
	const [firstFrameGate] = useState(() => {
		let open: () => void = () => undefined;
		const opened = new Promise<void>((resolve) => {
			open = resolve;
			setTimeout(resolve, CURSOR_ASSET_PRELOAD_FALLBACK_MS);
		});
		return { opened, open: () => open() };
	});
	useEffect(() => {
		if (!videoReady) return;
		// After the editor has committed and painted the revealed preview.
		const idle = requestIdleCallback(firstFrameGate.open, { timeout: 1_000 });
		return () => cancelIdleCallback(idle);
	}, [firstFrameGate, videoReady]);
	return firstFrameGate.opened;
}

/** What the composed frames and layout passes tell the DOM overlays, as React state. */
export function usePreviewOverlayState(
	engine: PreviewSceneEngine,
	keystrokeCanvas: RefObject<KeystrokeOverlayCanvasHandle | null>,
) {
	const [previewViewportWidth, setPreviewViewportWidth] = useState(640);
	const [sceneTransform, setSceneTransform] = useState<SceneTransformState>({
		scale: 1,
		x: 0,
		y: 0,
	});
	const [recordingRect, setRecordingRect] = useState<AnnotationRecordingRect>({
		x: 0,
		y: 0,
		width: 0,
		height: 0,
	});
	useEffect(() => {
		const hooks = engine.hooks;
		hooks.renderKeystrokes = (timelineTimeMs, sourceTimeMs) =>
			keystrokeCanvas.current?.render(timelineTimeMs, sourceTimeMs);
		hooks.onSceneTransform = (scale, x, y) => setSceneTransform({ scale, x, y });
		hooks.onLayout = (width: number, maskRect: SceneMaskRect) => {
			setPreviewViewportWidth((current) =>
				Math.abs(current - width) < 0.5 ? current : width,
			);
			setRecordingRect((current) => {
				if (
					Math.abs(current.x - maskRect.x) < 0.1 &&
					Math.abs(current.y - maskRect.y) < 0.1 &&
					Math.abs(current.width - maskRect.width) < 0.1 &&
					Math.abs(current.height - maskRect.height) < 0.1
				) {
					return current;
				}

				return {
					x: maskRect.x,
					y: maskRect.y,
					width: maskRect.width,
					height: maskRect.height,
				};
			});
		};
	}, [engine, keystrokeCanvas]);
	const getKeystrokeTimes = useCallback(
		() => ({
			timelineTimeMs: engine.timelineTime * 1000,
			sourceTimeMs: engine.sourceTimeMs,
		}),
		[engine],
	);
	return { previewViewportWidth, sceneTransform, recordingRect, getKeystrokeTimes };
}

/**
 * Creates the Pixi renderer in `container`. Rasterizing the current cursor style takes
 * tens of milliseconds of main-thread work; the renderer and the first frame do not wait
 * for it (other styles are rasterized when selected, see usePreviewRenderer).
 */
export function usePreviewMount(
	engine: PreviewSceneEngine,
	container: RefObject<HTMLDivElement | null>,
	firstFrameOpened: Promise<void>,
	onError: (error: string) => void,
) {
	const [pixiReady, setPixiReady] = useState(false);
	// Bumped when the cursor overlay joins the scene after the first frame.
	const [cursorOverlayGeneration, setCursorOverlayGeneration] = useState(0);
	useEffect(() => {
		const element = container.current;
		if (!element) return;

		const cursorAssetsReady = firstFrameOpened
			.then(() => preloadCursorAssets(engine.cursorStyle))
			.then(
				() => true,
				(error) => {
					console.warn(
						"Native cursor assets are unavailable in preview; continuing without cursor overlay.",
						error,
					);
					return false;
				},
			);
		return engine.mount(element, cursorAssetsReady, {
			onReady: setPixiReady,
			onCursorOverlay: () => setCursorOverlayGeneration((generation) => generation + 1),
			onError,
		});
	}, [engine, container, firstFrameOpened, onError]);
	return { pixiReady, cursorOverlayGeneration };
}

/** The source video, its transport and the ticker, once the renderer and video are ready. */
export function usePreviewRenderer(
	engine: PreviewSceneEngine,
	{
		pixiReady,
		videoReady,
		autoPlay,
		onPreviewReadyChange,
		onTimeUpdate,
		onPlayStateChange,
	}: {
		pixiReady: boolean;
		videoReady: boolean;
		autoPlay: boolean;
		onPreviewReadyChange?: (ready: boolean) => void;
		onTimeUpdate: (time: number) => void;
		onPlayStateChange: (playing: boolean) => void;
	},
) {
	useEffect(() => {
		onPreviewReadyChange?.(videoReady);
	}, [onPreviewReadyChange, videoReady]);

	useEffect(() => {
		if (!pixiReady || !videoReady) return;
		return engine.attachVideo({ autoPlay, onTimeUpdate, onPlayStateChange });
	}, [engine, autoPlay, onPlayStateChange, onTimeUpdate, pixiReady, videoReady]);

	// A new webcam layout wakes the ticker (see previewSceneInputs).
	useEffect(() => {
		if (!pixiReady || !videoReady) return;
		return engine.startComposing();
	}, [engine, pixiReady, videoReady]);
}
