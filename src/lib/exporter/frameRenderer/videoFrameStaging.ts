import type { ExportRenderBackend } from "../types";
import { configureHighQuality2DContext } from "./textureSources";

/** The video frame staging slots: the recording, a video wallpaper and the webcam. */
export type VideoFrameSlot = "scene" | "background" | "webcam";

interface VideoFrameSlotState {
	stagingCanvas: HTMLCanvasElement | null;
	stagingContext: CanvasRenderingContext2D | null;
	/** WebGPU: the decoded frame last uploaded, and the clone the texture holds in its place. */
	retainedSourceFrame: VideoFrame | null;
	retainedTextureFrame: VideoFrame | null;
	/** WebGPU: the frame detached to an ImageBitmap (recording and wallpaper only). */
	bitmap: ImageBitmap | null;
	bitmapTimestamp: number | null;
}

function createSlotState(): VideoFrameSlotState {
	return {
		stagingCanvas: null,
		stagingContext: null,
		retainedSourceFrame: null,
		retainedTextureFrame: null,
		bitmap: null,
		bitmapTimestamp: null,
	};
}

/**
 * Turns decoded video frames into sources a Pixi texture can upload. WebGL copies each frame to
 * a staging canvas; WebGPU detaches it to an ImageBitmap or uploads a retained clone, so the
 * decoder can close its frame while the texture still shows it.
 */
export class VideoFrameStager {
	private readonly slots: Record<VideoFrameSlot, VideoFrameSlotState> = {
		scene: createSlotState(),
		background: createSlotState(),
		webcam: createSlotState(),
	};

	constructor(private readonly backend: ExportRenderBackend) {}

	/** A source for `frame` that stays valid after the decoder closes the frame. */
	async detach(
		frame: VideoFrame,
		kind: "scene" | "background",
		fallbackWidth: number,
		fallbackHeight: number,
	): Promise<CanvasImageSource | VideoFrame> {
		if (this.backend !== "webgpu" || typeof createImageBitmap !== "function") {
			return this.stageForTexture(frame, kind, fallbackWidth, fallbackHeight);
		}

		const slot = this.slots[kind];
		if (slot.bitmapTimestamp === frame.timestamp && slot.bitmap) {
			return slot.bitmap;
		}

		try {
			const bitmap = await createImageBitmap(frame);
			this.closeBitmap(slot);
			slot.bitmap = bitmap;
			slot.bitmapTimestamp = frame.timestamp;
			return bitmap;
		} catch (error) {
			console.warn(
				`[FrameRenderer] Failed to detach ${kind} VideoFrame to ImageBitmap, falling back to retained VideoFrame:`,
				error,
			);
			return this.stageForTexture(frame, kind, fallbackWidth, fallbackHeight);
		}
	}

	stageForTexture(
		frame: VideoFrame,
		kind: VideoFrameSlot,
		fallbackWidth: number,
		fallbackHeight: number,
	): CanvasImageSource | VideoFrame {
		// Keep webcam uploads on the older canvas-staged path. The newer
		// retained-VideoFrame upload path is fine for the main scene/background,
		// but it has produced unstable webcam overlays in exports.
		if (kind === "webcam") {
			return this.stageFrameOnCanvas(frame, kind, fallbackWidth, fallbackHeight);
		}

		if (this.backend === "webgpu") {
			return this.retain(frame, kind, fallbackWidth, fallbackHeight);
		}

		return this.stageFrameOnCanvas(frame, kind, fallbackWidth, fallbackHeight);
	}

	/** Copies `source` to the slot's staging canvas (or returns it when there is none). */
	stageImage<T extends CanvasImageSource | VideoFrame>(
		source: T,
		kind: VideoFrameSlot,
		width: number,
		height: number,
	): T | HTMLCanvasElement {
		const staging = this.ensureStagingCanvas(kind, width, height);
		if (!staging) {
			return source;
		}

		staging.context.clearRect(0, 0, staging.canvas.width, staging.canvas.height);
		staging.context.drawImage(source, 0, 0, staging.canvas.width, staging.canvas.height);
		return staging.canvas;
	}

	/** Closes every retained frame and bitmap. */
	dispose(): void {
		for (const slot of Object.values(this.slots)) {
			slot.retainedTextureFrame?.close();
			slot.retainedSourceFrame = null;
			slot.retainedTextureFrame = null;
			this.closeBitmap(slot);
			slot.stagingCanvas = null;
			slot.stagingContext = null;
		}
	}

	private retain(
		frame: VideoFrame,
		kind: VideoFrameSlot,
		fallbackWidth: number,
		fallbackHeight: number,
	): CanvasImageSource | VideoFrame {
		const slot = this.slots[kind];
		if (slot.retainedSourceFrame === frame && slot.retainedTextureFrame) {
			return slot.retainedTextureFrame;
		}

		try {
			const retainedFrame = new VideoFrame(frame, {
				timestamp: frame.timestamp,
			});
			slot.retainedTextureFrame?.close();
			slot.retainedSourceFrame = frame;
			slot.retainedTextureFrame = retainedFrame;
			return retainedFrame;
		} catch (error) {
			console.warn(
				`[FrameRenderer] Failed to retain ${kind} VideoFrame, falling back to staging canvas:`,
				error,
			);
			return this.stageFrameOnCanvas(frame, kind, fallbackWidth, fallbackHeight);
		}
	}

	private stageFrameOnCanvas(
		frame: VideoFrame,
		kind: VideoFrameSlot,
		fallbackWidth: number,
		fallbackHeight: number,
	): CanvasImageSource | VideoFrame {
		const width = Math.max(1, frame.displayWidth || fallbackWidth);
		const height = Math.max(1, frame.displayHeight || fallbackHeight);
		return this.stageImage(frame, kind, width, height);
	}

	private ensureStagingCanvas(
		kind: VideoFrameSlot,
		width: number,
		height: number,
	): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } | null {
		const slot = this.slots[kind];
		const targetWidth = Math.max(1, Math.ceil(width));
		const targetHeight = Math.max(1, Math.ceil(height));
		const currentCanvas = slot.stagingCanvas;
		const currentContext = slot.stagingContext;

		if (
			currentCanvas?.width === targetWidth &&
			currentCanvas.height === targetHeight &&
			currentContext
		) {
			return { canvas: currentCanvas, context: currentContext };
		}

		const canvas = document.createElement("canvas");
		canvas.width = targetWidth;
		canvas.height = targetHeight;
		const context = configureHighQuality2DContext(
			canvas.getContext("2d", { willReadFrequently: true }),
		);
		if (!context) {
			return null;
		}

		slot.stagingCanvas = canvas;
		slot.stagingContext = context;
		return { canvas, context };
	}

	private closeBitmap(slot: VideoFrameSlotState): void {
		slot.bitmap?.close();
		slot.bitmap = null;
		slot.bitmapTimestamp = null;
	}
}
