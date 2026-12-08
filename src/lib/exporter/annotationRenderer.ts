import { prepareAnnotationMasks, renderSpotlightMasks } from "@/lib/scene/frame/annotationMask";
import { type AnnotationRegion, BLUR_ANNOTATION_STRENGTH } from "@/lib/scene/model/annotations";
import { usesTextFx } from "@/lib/scene/textFx/textFx";
import { renderAnimatedText } from "./animatedTextRenderer";
import { renderArrow } from "./annotationArrow";
import { renderText, renderTextAnnotationToCanvas } from "./annotationText";

export interface AnnotationRenderAssets {
	imageCache: Map<string, HTMLImageElement>;
}

interface AnnotationSceneTransform {
	scale: number;
	x: number;
	y: number;
}

interface AnnotationCoordinateRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

function transformAnnotationRect(
	rect: { x: number; y: number; width: number; height: number },
	sceneTransform?: AnnotationSceneTransform,
) {
	if (!sceneTransform) {
		return rect;
	}

	return {
		x: rect.x * sceneTransform.scale + sceneTransform.x,
		y: rect.y * sceneTransform.scale + sceneTransform.y,
		width: rect.width * sceneTransform.scale,
		height: rect.height * sceneTransform.scale,
	};
}

const annotationImagePromiseCache = new Map<string, Promise<HTMLImageElement | null>>();

let blurBufferCanvas: HTMLCanvasElement | null = null;
function getBlurBufferCanvas(): HTMLCanvasElement | null {
	if (typeof document === "undefined") return null;
	blurBufferCanvas ??= document.createElement("canvas");
	return blurBufferCanvas;
}

function getAnnotationImageContent(annotation: AnnotationRegion): string | null {
	const source = annotation.imageContent || annotation.content;
	if (!source?.startsWith("data:image")) {
		return null;
	}

	return source;
}

function loadAnnotationImage(source: string): Promise<HTMLImageElement | null> {
	const cachedPromise = annotationImagePromiseCache.get(source);
	if (cachedPromise) {
		return cachedPromise;
	}

	const loadPromise = new Promise<HTMLImageElement | null>((resolve) => {
		const img = new Image();
		img.onload = () => resolve(img);
		img.onerror = () => {
			console.error("[AnnotationRenderer] Failed to load image annotation");
			resolve(null);
		};
		img.src = source;
	});

	annotationImagePromiseCache.set(source, loadPromise);
	return loadPromise;
}

export async function preloadAnnotationAssets(
	annotations: AnnotationRegion[] = [],
): Promise<AnnotationRenderAssets> {
	const uniqueSources = [
		...new Set(
			annotations
				.filter((annotation) => annotation.type === "image")
				.map((annotation) => getAnnotationImageContent(annotation))
				.filter((source): source is string => !!source),
		),
	];

	if (uniqueSources.length === 0) {
		return { imageCache: new Map() };
	}

	const loadedSources = await Promise.all(
		uniqueSources.map(async (source) => {
			const image = await loadAnnotationImage(source);
			return image ? ([source, image] as const) : null;
		}),
	);

	return {
		imageCache: new Map(
			loadedSources.filter((entry): entry is readonly [string, HTMLImageElement] => !!entry),
		),
	};
}

async function renderImage(
	ctx: CanvasRenderingContext2D,
	annotation: AnnotationRegion,
	x: number,
	y: number,
	width: number,
	height: number,
	assets?: AnnotationRenderAssets,
): Promise<void> {
	const source = getAnnotationImageContent(annotation);
	if (!source) {
		return;
	}

	const img = assets?.imageCache.get(source) ?? (await loadAnnotationImage(source));
	if (!img) {
		return;
	}

	const imgAspect = img.width / img.height;
	const boxAspect = width / height;

	let drawWidth = width;
	let drawHeight = height;
	let drawX = x;
	let drawY = y;

	if (imgAspect > boxAspect) {
		drawHeight = width / imgAspect;
		drawY = y + (height - drawHeight) / 2;
	} else {
		drawWidth = height * imgAspect;
		drawX = x + (width - drawWidth) / 2;
	}

	ctx.drawImage(img, drawX, drawY, drawWidth, drawHeight);
}

/** Where and when `renderAnnotations` draws; read once at the start of each call. */
export interface AnnotationRenderOptions {
	canvasWidth: number;
	canvasHeight: number;
	currentTimeMs: number;
	/** Defaults to 1. */
	scaleFactor?: number;
	assets?: AnnotationRenderAssets;
	sceneTransform?: AnnotationSceneTransform;
	coordinateRect?: AnnotationCoordinateRect;
}

/** The classic canvas blur of a blur annotation without a mask (masks are Pixi passes). */
function renderBlurAnnotation(
	ctx: CanvasRenderingContext2D,
	annotation: AnnotationRegion,
	box: AnnotationCoordinateRect,
	effectiveScaleFactor: number,
	canvasWidth: number,
	canvasHeight: number,
): void {
	const blurStrength =
		(annotation.blurIntensity ?? BLUR_ANNOTATION_STRENGTH) * effectiveScaleFactor;

	ctx.save();

	ctx.beginPath();
	const borderRadius = (annotation.style.borderRadius ?? 0) * effectiveScaleFactor;
	ctx.roundRect(box.x, box.y, box.width, box.height, borderRadius);
	ctx.clip();

	drawBlurredRegion(ctx, annotation, box, blurStrength, canvasWidth, canvasHeight);

	ctx.restore();
}

/** Blurs the box plus a blur-sized margin (inside the canvas) through the shared buffer canvas. */
function drawBlurredRegion(
	ctx: CanvasRenderingContext2D,
	annotation: AnnotationRegion,
	box: AnnotationCoordinateRect,
	blurStrength: number,
	canvasWidth: number,
	canvasHeight: number,
): void {
	const padding = Math.ceil(blurStrength * 2);
	const sx = Math.max(0, box.x - padding);
	const sy = Math.max(0, box.y - padding);
	const sw = Math.min(canvasWidth - sx, box.width + padding * 2);
	const sh = Math.min(canvasHeight - sy, box.height + padding * 2);
	if (!(sw > 0 && sh > 0)) return;

	const buffer = getBlurBufferCanvas();
	if (!buffer) return;
	buffer.width = sw;
	buffer.height = sh;
	const bCtx = buffer.getContext("2d");
	if (!bCtx) return;
	bCtx.drawImage(ctx.canvas, sx, sy, sw, sh, 0, 0, sw, sh);

	ctx.filter = `blur(${blurStrength}px)`;
	ctx.drawImage(buffer, sx, sy);

	if (annotation.blurColor && annotation.blurColor !== "transparent") {
		ctx.filter = "none";
		ctx.fillStyle = annotation.blurColor;
		ctx.fillRect(box.x, box.y, box.width, box.height);
	}
}

/** Draws a text, figure or blur annotation (everything but images, which load async). */
function renderSyncAnnotation(
	ctx: CanvasRenderingContext2D,
	annotation: AnnotationRegion,
	box: AnnotationCoordinateRect,
	effectiveScaleFactor: number,
	currentTimeMs: number,
	canvasWidth: number,
	canvasHeight: number,
): void {
	const { x, y, width, height } = box;
	switch (annotation.type) {
		case "text":
			if (usesTextFx(annotation)) {
				renderAnimatedText(
					ctx,
					annotation,
					{ x, y, width, height },
					effectiveScaleFactor,
					currentTimeMs,
				);
			} else {
				renderText(ctx, annotation, x, y, width, height, effectiveScaleFactor);
			}
			break;

		case "figure":
			if (annotation.figureData) {
				renderArrow(ctx, annotation.figureData, box, effectiveScaleFactor);
			}
			break;

		case "blur":
			if (annotation.mask) break;
			renderBlurAnnotation(
				ctx,
				annotation,
				box,
				effectiveScaleFactor,
				canvasWidth,
				canvasHeight,
			);
			break;
	}
}

export async function renderAnnotations(
	ctx: CanvasRenderingContext2D,
	annotations: AnnotationRegion[],
	options: AnnotationRenderOptions,
): Promise<void> {
	const { canvasWidth, canvasHeight, currentTimeMs, assets, sceneTransform, coordinateRect } =
		options;
	const scaleFactor = options.scaleFactor ?? 1;
	const activeAnnotations = annotations.filter(
		(ann) => currentTimeMs >= ann.startMs && currentTimeMs <= ann.endMs,
	);

	const sortedAnnotations = [...activeAnnotations].sort((a, b) => a.zIndex - b.zIndex);
	const annotationRect = coordinateRect ?? {
		x: 0,
		y: 0,
		width: canvasWidth,
		height: canvasHeight,
	};

	// Spotlights dim the scene under every other annotation, like the preview's spotlight layer.
	// Pixelate and soft-blur masks are Pixi passes on the recording (see maskPass.ts).
	renderSpotlightMasks(
		ctx,
		prepareAnnotationMasks(activeAnnotations, currentTimeMs, {
			frameWidth: canvasWidth,
			frameHeight: canvasHeight,
			recordingRect: annotationRect,
			camera: sceneTransform ?? { scale: 1, x: 0, y: 0 },
		}),
		canvasWidth,
		canvasHeight,
	);

	for (const annotation of sortedAnnotations) {
		const rect = transformAnnotationRect(
			{
				x: annotationRect.x + (annotation.position.x / 100) * annotationRect.width,
				y: annotationRect.y + (annotation.position.y / 100) * annotationRect.height,
				width: (annotation.size.width / 100) * annotationRect.width,
				height: (annotation.size.height / 100) * annotationRect.height,
			},
			sceneTransform,
		);
		const effectiveScaleFactor = scaleFactor * (sceneTransform?.scale ?? 1);

		if (annotation.type === "image") {
			await renderImage(ctx, annotation, rect.x, rect.y, rect.width, rect.height, assets);
		} else {
			renderSyncAnnotation(
				ctx,
				annotation,
				rect,
				effectiveScaleFactor,
				currentTimeMs,
				canvasWidth,
				canvasHeight,
			);
		}
	}
}

export async function renderAnnotationToCanvas(
	annotation: AnnotationRegion,
	width: number,
	height: number,
	scaleFactor: number = 1,
	assets?: AnnotationRenderAssets,
): Promise<HTMLCanvasElement | null> {
	if (annotation.type === "text") {
		return renderTextAnnotationToCanvas(annotation, width, height, scaleFactor, 1);
	}
	const canvasWidth = Math.max(1, Math.ceil(width));
	const canvasHeight = Math.max(1, Math.ceil(height));
	const canvas = document.createElement("canvas");
	canvas.width = canvasWidth;
	canvas.height = canvasHeight;

	const ctx = canvas.getContext("2d");
	if (!ctx) {
		return null;
	}

	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = "high";

	switch (annotation.type) {
		case "image":
			await renderImage(ctx, annotation, 0, 0, canvasWidth, canvasHeight, assets);
			break;

		case "figure":
			if (!annotation.figureData) {
				return null;
			}

			renderArrow(
				ctx,
				annotation.figureData,
				{ x: 0, y: 0, width: canvasWidth, height: canvasHeight },
				scaleFactor,
			);
			break;
		case "blur":
			// Blur annotations must sample already-rendered scene pixels,
			// so they cannot be rasterized as standalone sprites.
			return null;
	}

	return canvas;
}
