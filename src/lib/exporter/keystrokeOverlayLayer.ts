import { Container, Sprite, Texture } from "pixi.js";
import type { KeystrokeOverlayData } from "@/lib/keystrokeOverlay";
import {
	drawKeystrokeOverlayBox,
	type KeystrokeCaptionContext,
	measureCaptionBoxRect,
	type PreparedKeystrokeOverlay,
	prepareKeystrokeOverlay,
} from "@/lib/keystrokeOverlayCanvas";

interface UpdatableTextureSource {
	update: () => void;
}

function createContext(width: number, height: number) {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Failed to create keystroke overlay canvas");
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = "high";
	return { canvas, ctx };
}

/**
 * The keystroke overlay as a Pixi sprite for the exporter. The box is rasterized with
 * the shared canvas drawing (`keystrokeOverlayCanvas.ts`) only when its text or size changes;
 * position and fade are sprite properties, so most frames cost nothing extra.
 */
export class KeystrokeOverlayLayer {
	readonly container = new Container();
	private readonly measure = createContext(1, 1);
	private raster: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null;
	private sprite: Sprite | null = null;
	private renderKey: string | null = null;
	private current: PreparedKeystrokeOverlay | null = null;

	constructor(
		private readonly data: KeystrokeOverlayData,
		private readonly width: number,
		private readonly height: number,
		private readonly captions: KeystrokeCaptionContext | null,
	) {
		this.container.visible = false;
	}

	/** Shows the overlay for an output frame; `sourceTimeMs` places the captions it avoids. */
	update(timelineTimeMs: number, sourceTimeMs: number): void {
		const ctx = this.measure.ctx;
		const overlay = prepareKeystrokeOverlay(
			ctx,
			this.data,
			this.width,
			this.height,
			timelineTimeMs,
			() => measureCaptionBoxRect(ctx, this.captions, this.width, this.height, sourceTimeMs),
		);
		this.current = overlay;
		if (!overlay) {
			this.container.visible = false;
			return;
		}
		// The sprite sits on whole pixels and the box's sub-pixel offset is drawn into the
		// raster, so the box is antialiased exactly like the canvas paths (no resampling).
		const { x, y } = overlay.layout.box;
		const phaseX = x - Math.floor(x);
		const phaseY = y - Math.floor(y);
		const key = `${overlay.key}|${phaseX.toFixed(3)}|${phaseY.toFixed(3)}`;
		if (key !== this.renderKey) this.rasterize(overlay, phaseX, phaseY, key);
		const sprite = this.sprite;
		if (!sprite) return;
		sprite.position.set(Math.floor(x), Math.floor(y));
		sprite.alpha = overlay.opacity;
		this.container.visible = true;
	}

	/** Draws the current overlay onto a full-frame 2D canvas (the blur-annotation path). */
	drawTo(ctx: CanvasRenderingContext2D): void {
		const overlay = this.current;
		if (!overlay || !this.container.visible) return;
		ctx.save();
		ctx.globalAlpha = overlay.opacity;
		drawKeystrokeOverlayBox(ctx, overlay, overlay.layout.box.x, overlay.layout.box.y);
		ctx.restore();
	}

	private rasterize(
		overlay: PreparedKeystrokeOverlay,
		phaseX: number,
		phaseY: number,
		key: string,
	): void {
		// One spare pixel holds any sub-pixel offset, so the canvas keeps its size while the
		// box bounces.
		const width = Math.max(1, Math.ceil(overlay.layout.box.width) + 1);
		const height = Math.max(1, Math.ceil(overlay.layout.box.height) + 1);
		if (this.raster?.canvas.width !== width || this.raster.canvas.height !== height) {
			this.raster = createContext(width, height);
			const texture = Texture.from(this.raster.canvas);
			if (this.sprite) {
				const previous = this.sprite.texture;
				this.sprite.texture = texture;
				previous.destroy(true);
			} else {
				this.sprite = new Sprite(texture);
				this.container.addChild(this.sprite);
			}
		}
		const { canvas, ctx } = this.raster;
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		drawKeystrokeOverlayBox(ctx, overlay, phaseX, phaseY);
		(this.sprite?.texture.source as unknown as UpdatableTextureSource | undefined)?.update();
		this.renderKey = key;
	}

	destroy(): void {
		this.sprite?.destroy({ texture: true, textureSource: true });
		this.sprite = null;
		this.raster = null;
		this.current = null;
		this.renderKey = null;
		this.container.destroy({ children: true });
	}
}
