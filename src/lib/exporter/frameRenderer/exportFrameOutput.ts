import type { SceneCameraState } from "@/lib/scene/camera/sceneCamera";
import { isCanvasCompositedAnnotation } from "@/lib/scene/frame/annotationMask";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import {
	type AnnotationRenderAssets,
	type AnnotationRenderOptions,
	renderAnnotations,
} from "../annotationRenderer";
import { configureHighQuality2DContext } from "./textureSources";

interface CompositeCanvas {
	canvas: HTMLCanvasElement;
	context: CanvasRenderingContext2D;
}

/**
 * The canvas the encoder reads for a frame: the Pixi canvas, or a 2D composite of it when blur
 * annotations must sample the rendered scene (those draw on the canvas with the overlays above
 * them).
 */
export class ExportFrameOutput {
	private compositeCanvas: CompositeCanvas | null = null;
	private outputCanvasOverride: HTMLCanvasElement | null = null;
	/** Refilled before every `renderAnnotations` call, so the frame loop allocates no options. */
	private readonly annotationRenderOptions: AnnotationRenderOptions = {
		canvasWidth: 0,
		canvasHeight: 0,
		currentTimeMs: 0,
	};

	constructor(
		private readonly annotations: AnnotationRegion[],
		private readonly width: number,
		private readonly height: number,
	) {}

	/** Whether a blur annotation is on screen at `timeMs`, so the frame needs compositing. */
	hasActiveBlurAnnotations(timeMs: number): boolean {
		return this.annotations.some(
			(annotation) =>
				isCanvasCompositedAnnotation(annotation) &&
				timeMs >= annotation.startMs &&
				timeMs <= annotation.endMs,
		);
	}

	/** The frame is the Pixi canvas as rendered. */
	resetToSceneCanvas(): void {
		this.outputCanvasOverride = null;
	}

	/**
	 * Copies `sceneCanvas` (rendered without the overlays) to the composite canvas and draws the
	 * annotations on it, under the camera; the composite becomes the frame. Returns its context
	 * for the overlays to draw on, or null without a composite canvas (the frame is then the
	 * scene canvas).
	 */
	async composeBlurAnnotations(
		sceneCanvas: HTMLCanvasElement,
		timeMs: number,
		scaleFactor: number,
		assets: AnnotationRenderAssets | null,
		camera: Readonly<SceneCameraState>,
		maskRect: AnnotationRenderOptions["coordinateRect"],
	): Promise<CanvasRenderingContext2D | null> {
		const compositeState = this.ensureCompositeCanvas();
		if (!compositeState) {
			this.outputCanvasOverride = null;
			return null;
		}

		const { canvas, context } = compositeState;
		context.clearRect(0, 0, canvas.width, canvas.height);
		context.drawImage(sceneCanvas, 0, 0);

		const annotationOptions = this.annotationRenderOptions;
		annotationOptions.canvasWidth = this.width;
		annotationOptions.canvasHeight = this.height;
		annotationOptions.currentTimeMs = timeMs;
		annotationOptions.scaleFactor = scaleFactor;
		annotationOptions.assets = assets ?? undefined;
		annotationOptions.sceneTransform = {
			scale: camera.appliedScale,
			x: camera.x,
			y: camera.y,
		};
		annotationOptions.coordinateRect = maskRect;
		await renderAnnotations(context, this.annotations, annotationOptions);

		this.outputCanvasOverride = canvas;
		return context;
	}

	getCanvas(sceneCanvas: HTMLCanvasElement): HTMLCanvasElement {
		return this.outputCanvasOverride ?? sceneCanvas;
	}

	dispose(): void {
		this.compositeCanvas = null;
		this.outputCanvasOverride = null;
	}

	private ensureCompositeCanvas(): CompositeCanvas | null {
		const targetWidth = Math.max(1, Math.ceil(this.width));
		const targetHeight = Math.max(1, Math.ceil(this.height));

		if (
			this.compositeCanvas?.canvas.width === targetWidth &&
			this.compositeCanvas.canvas.height === targetHeight
		) {
			return this.compositeCanvas;
		}

		const canvas = document.createElement("canvas");
		canvas.width = targetWidth;
		canvas.height = targetHeight;

		const context = configureHighQuality2DContext(canvas.getContext("2d"));
		if (!context) {
			return null;
		}

		this.compositeCanvas = {
			canvas,
			context,
		};

		return this.compositeCanvas;
	}
}
