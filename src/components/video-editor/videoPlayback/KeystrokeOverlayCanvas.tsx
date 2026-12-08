import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
} from "react";
import type { KeystrokeOverlayData } from "@/lib/keystrokeOverlay";
import { type KeystrokeCaptionContext, renderKeystrokeOverlay } from "@/lib/keystrokeOverlayCanvas";
import {
	type AutoCaptionSettings,
	type CaptionCue,
	hasVisibleCaptions,
} from "@/lib/scene/model/captions";

export interface KeystrokeOverlayCanvasHandle {
	/** Draws the overlay for a timeline time; `sourceTimeMs` places the captions it avoids. */
	render: (timelineTimeMs: number, sourceTimeMs: number) => void;
}

interface Props {
	overlay: KeystrokeOverlayData;
	autoCaptions: CaptionCue[];
	autoCaptionSettings?: AutoCaptionSettings;
	/** The preview's current times, for redraws that are not driven by playback. */
	getTimes: () => { timelineTimeMs: number; sourceTimeMs: number };
}

/**
 * The keystroke overlay in the editor preview: a canvas over the whole frame, drawn with the
 * exporters' code (`renderKeystrokeOverlay`) at the frame's size in CSS pixels. Playback
 * redraws it from the preview ticker, so its fades run at the display rate.
 */
export const KeystrokeOverlayCanvas = forwardRef<KeystrokeOverlayCanvasHandle, Props>(
	function KeystrokeOverlayCanvas({ overlay, autoCaptions, autoCaptionSettings, getTimes }, ref) {
		const canvasRef = useRef<HTMLCanvasElement | null>(null);
		const sizeRef = useRef({ width: 0, height: 0 });
		const drewRef = useRef(false);
		const captions = useMemo<KeystrokeCaptionContext | null>(
			() =>
				autoCaptionSettings && hasVisibleCaptions(autoCaptionSettings, autoCaptions)
					? { cues: autoCaptions, settings: autoCaptionSettings }
					: null,
			[autoCaptions, autoCaptionSettings],
		);
		// The ticker's and the resize observer's redraws read the committed props.
		const latest = useRef({ overlay, captions, getTimes });
		useLayoutEffect(() => {
			latest.current = { overlay, captions, getTimes };
		});

		const render = useCallback((timelineTimeMs: number, sourceTimeMs: number) => {
			const canvas = canvasRef.current;
			const { width, height } = sizeRef.current;
			if (!canvas || width <= 0 || height <= 0) return;
			const dpr = window.devicePixelRatio || 1;
			const backingWidth = Math.max(1, Math.round(width * dpr));
			const backingHeight = Math.max(1, Math.round(height * dpr));
			if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
				canvas.width = backingWidth;
				canvas.height = backingHeight;
				drewRef.current = true;
			}
			const ctx = canvas.getContext("2d");
			if (!ctx) return;
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			if (drewRef.current) ctx.clearRect(0, 0, width, height);
			drewRef.current =
				renderKeystrokeOverlay(
					ctx,
					latest.current.overlay,
					width,
					height,
					timelineTimeMs,
					sourceTimeMs,
					latest.current.captions,
				) !== null;
		}, []);

		const redraw = useCallback(() => {
			const { timelineTimeMs, sourceTimeMs } = latest.current.getTimes();
			render(timelineTimeMs, sourceTimeMs);
		}, [render]);

		useImperativeHandle(ref, () => ({ render }), [render]);

		useEffect(() => {
			const canvas = canvasRef.current;
			if (!canvas) return;
			const observer = new ResizeObserver(([entry]) => {
				sizeRef.current = {
					width: entry.contentRect.width,
					height: entry.contentRect.height,
				};
				redraw();
			});
			observer.observe(canvas);
			return () => observer.disconnect();
		}, [redraw]);

		// Settings, the edit or the captions changed: show the result at the current time.
		// biome-ignore lint/correctness/useExhaustiveDependencies: the props are read through `latest`.
		useEffect(() => {
			redraw();
		}, [overlay, captions, redraw]);

		return (
			<canvas
				ref={canvasRef}
				data-keystroke-overlay
				aria-hidden="true"
				className="pointer-events-none absolute inset-0 size-full"
			/>
		);
	},
);
