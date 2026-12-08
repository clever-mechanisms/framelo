import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { getAnimatedTextOverscan } from "@/lib/exporter/animatedTextRenderer";
import {
	type AnimatedTextSurface,
	createAnimatedTextSurface,
	redrawAnimatedTextSurface,
} from "@/lib/exporter/animatedTextSurface";
import { bucketTextRasterScale } from "@/lib/exporter/textRasterScale";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import { editorPlayheadChannel } from "../videoPlayback/playbackTimeThrottle";

/**
 * Preview of a text annotation with fx, drawn by the exporter's own canvas
 * renderer and driven by the playhead (never CSS animations), so a scrubbed
 * frame matches the exported frame. While the editor plays, it follows the
 * per-frame playhead channel; otherwise the committed playhead time.
 */
export function AnimatedTextCanvas({
	annotation,
	width,
	height,
	sizeScale,
	interactionScale,
	playheadTimeMs,
}: {
	annotation: AnnotationRegion;
	/** Box size in overlay px; follows a resize drag live. */
	width: number;
	height: number;
	/** Recording width over the 1920 reference, as for plain text. */
	sizeScale: number;
	/** CSS zoom applied to the overlay (the camera zoom), for a sharp backing store. */
	interactionScale: number;
	playheadTimeMs: number;
}) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const surfaceRef = useRef<AnimatedTextSurface | null>(null);
	const playheadRef = useRef(playheadTimeMs);
	playheadRef.current = playheadTimeMs;
	const annotationRef = useRef(annotation);
	annotationRef.current = annotation;

	const margin = getAnimatedTextOverscan(annotation, width, height, sizeScale);
	const devicePixelRatio = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
	// Bucketed, so a zoom animation re-rasterizes at a few steps instead of every frame.
	const pixelRatio = bucketTextRasterScale(
		devicePixelRatio * interactionScale,
		width + margin * 2,
		height + margin * 2,
	);

	const currentTimeMs = useCallback(
		() =>
			editorPlayheadChannel.isPlaying
				? editorPlayheadChannel.time * 1000
				: playheadRef.current,
		[],
	);

	const draw = useCallback((timeMs: number) => {
		const surface = surfaceRef.current;
		if (!surface) return;
		redrawAnimatedTextSurface(surface, annotationRef.current, timeMs);
	}, []);

	useLayoutEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		surfaceRef.current = createAnimatedTextSurface(
			annotation,
			width,
			height,
			sizeScale,
			pixelRatio,
			() => canvas,
		);
		draw(currentTimeMs());
	}, [annotation, width, height, sizeScale, pixelRatio, draw, currentTimeMs]);

	useEffect(() => {
		if (!editorPlayheadChannel.isPlaying) draw(playheadTimeMs);
	}, [playheadTimeMs, draw]);

	useEffect(
		() => editorPlayheadChannel.subscribe((timelineSeconds) => draw(timelineSeconds * 1000)),
		[draw],
	);

	return (
		<canvas
			ref={canvasRef}
			data-animated-text={annotation.id}
			tabIndex={-1}
			aria-hidden="true"
			className="pointer-events-none absolute"
			style={{
				left: -margin,
				top: -margin,
				width: width + margin * 2,
				height: height + margin * 2,
			}}
		/>
	);
}
