import { Container, Sprite, Texture } from "pixi.js";
import { drawSquircleOnCanvas } from "@/lib/geometry/squircle";
import {
	type CaptionWordVisualState,
	captionHexToRgba,
	getCaptionScaledRadius,
	getCaptionShadowMetrics,
	getCaptionWordPillMetrics,
	getCaptionWordVisualState,
} from "@/lib/scene/captions/captionStyle";
import {
	type CaptionLayout,
	type CaptionTextMetrics,
	getCaptionBoxRect,
	getCaptionTextMetrics,
	layoutCaptionAt,
} from "@/lib/scene/compositor/captionLayer";
import {
	type AutoCaptionSettings,
	type CaptionCue,
	hasVisibleCaptions,
} from "@/lib/scene/model/captions";
import { configureHighQuality2DContext, type MutableVideoTextureSource } from "./textureSources";

interface CaptionRenderState {
	key: string;
	layout: CaptionLayout;
	metrics: CaptionTextMetrics;
	lineHeight: number;
	boxWidth: number;
	boxHeight: number;
	centerX: number;
	centerY: number;
}

interface MeasuredCaptionWord {
	text: string;
	wordX: number;
	wordWidth: number;
	visualState: CaptionWordVisualState;
}

function measureLineWords(
	ctx: CanvasRenderingContext2D,
	line: CaptionLayout["visibleLines"][number],
	settings: AutoCaptionSettings,
	boxWidth: number,
): MeasuredCaptionWord[] {
	let cursorX = (boxWidth - line.width) / 2;
	return line.words.map((word) => {
		const displayText = settings.uppercase ? word.text.toUpperCase() : word.text;
		const segmentText = `${word.leadingSpace ? " " : ""}${displayText}`;
		const segmentWidth = ctx.measureText(segmentText).width;
		const wordWidth = ctx.measureText(displayText).width;
		const wordX = cursorX + (segmentWidth - wordWidth);
		cursorX += segmentWidth;
		return {
			text: displayText,
			wordX,
			wordWidth,
			visualState: getCaptionWordVisualState(settings, word.state),
		};
	});
}

function applyCanvasShadow(ctx: CanvasRenderingContext2D, fontSize: number): void {
	const shadow = getCaptionShadowMetrics(fontSize);
	ctx.shadowOffsetX = shadow.offsetX;
	ctx.shadowOffsetY = shadow.offsetY;
	ctx.shadowBlur = shadow.blur;
	ctx.shadowColor = shadow.color;
}

function clearCanvasShadow(ctx: CanvasRenderingContext2D): void {
	ctx.shadowOffsetX = 0;
	ctx.shadowOffsetY = 0;
	ctx.shadowBlur = 0;
	ctx.shadowColor = "transparent";
}

function drawCaptionWordGlyph(
	ctx: CanvasRenderingContext2D,
	word: MeasuredCaptionWord,
	lineY: number,
	settings: AutoCaptionSettings,
	metrics: CaptionTextMetrics,
): void {
	const { visualState } = word;
	ctx.save();
	ctx.globalAlpha = visualState.opacity;

	let drawX = 0;
	if (visualState.scale !== 1) {
		ctx.translate(word.wordX + word.wordWidth / 2, lineY);
		ctx.scale(visualState.scale, visualState.scale);
		drawX = -word.wordWidth / 2;
	} else {
		ctx.translate(word.wordX, lineY);
	}

	if (metrics.strokeWidthPx > 0) {
		if (settings.textShadow) applyCanvasShadow(ctx, metrics.fontSize);
		ctx.lineJoin = "round";
		ctx.miterLimit = 2;
		ctx.lineWidth = metrics.strokeWidthPx * 2;
		ctx.strokeStyle = settings.strokeColor;
		ctx.strokeText(word.text, drawX, 0);
		clearCanvasShadow(ctx);
	} else if (settings.textShadow) {
		applyCanvasShadow(ctx, metrics.fontSize);
	}

	ctx.fillStyle = visualState.color;
	ctx.fillText(word.text, drawX, 0);
	ctx.restore();
}

/**
 * The auto captions over the scene: the visible page of the active cue, rasterized to a canvas
 * sprite whenever its words or highlight change.
 */
export class CaptionOverlayLayer {
	readonly container = new Container();
	private measureCanvas: HTMLCanvasElement | null = null;
	private measureCtx: CanvasRenderingContext2D | null = null;
	private canvas: HTMLCanvasElement | null = null;
	private ctx: CanvasRenderingContext2D | null = null;
	private sprite: Sprite | null = null;
	private textureSource: MutableVideoTextureSource | null = null;
	private renderKey: string | null = null;
	/** Caption text size: the output size and the caption settings never change. */
	private textMetrics: CaptionTextMetrics | null = null;

	constructor(
		private readonly cues: CaptionCue[] | undefined,
		private readonly settings: AutoCaptionSettings | undefined,
		private readonly outputWidth: number,
		private readonly outputHeight: number,
	) {
		this.container.visible = false;
	}

	/** Prepares the text measuring; captions stay hidden when disabled or without cues. */
	setup(): void {
		if (!this.settings || !hasVisibleCaptions(this.settings, this.cues)) {
			return;
		}

		this.measureCanvas = document.createElement("canvas");
		this.measureCanvas.width = 1;
		this.measureCanvas.height = 1;
		this.measureCtx = configureHighQuality2DContext(this.measureCanvas.getContext("2d"));
		this.textMetrics = getCaptionTextMetrics(this.settings, this.outputWidth);
	}

	/** Shows the caption at `timeMs` of the recording, or hides the layer between cues. */
	update(timeMs: number): void {
		const state = this.buildRenderState(timeMs);
		if (!state) {
			if (this.sprite) {
				this.sprite.visible = false;
			}
			this.container.visible = false;
			this.renderKey = null;
			return;
		}

		const needsReraster =
			!this.sprite ||
			this.canvas?.width !== Math.max(1, Math.ceil(state.boxWidth)) ||
			this.canvas.height !== Math.max(1, Math.ceil(state.boxHeight)) ||
			this.renderKey !== state.key;

		if (needsReraster) {
			this.rasterize(state);
		}

		if (!this.sprite) {
			return;
		}

		this.container.visible = true;
		this.sprite.visible = true;
		this.sprite.position.set(state.centerX, state.centerY + state.layout.translateY);
		this.sprite.scale.set(state.layout.scale);
		this.sprite.alpha = state.layout.opacity;
	}

	/** Draws the visible caption onto a 2D composite of the output frame. */
	drawTo(context: CanvasRenderingContext2D): void {
		if (!this.container.visible || !this.sprite?.visible || !this.canvas) {
			return;
		}

		const drawWidth = this.canvas.width * this.sprite.scale.x;
		const drawHeight = this.canvas.height * this.sprite.scale.y;
		const drawX = this.sprite.x - drawWidth * this.sprite.anchor.x;
		const drawY = this.sprite.y - drawHeight * this.sprite.anchor.y;

		context.save();
		context.globalAlpha = this.sprite.alpha;
		context.drawImage(this.canvas, drawX, drawY, drawWidth, drawHeight);
		context.restore();
	}

	/** Adds the textures to destroy once the Pixi application is gone. */
	collectTextures(textures: Set<Texture>): void {
		if (this.sprite?.texture) textures.add(this.sprite.texture);
	}

	/** Forgets the canvases and the sprite (its texture is destroyed by the renderer). */
	dispose(): void {
		this.canvas = null;
		this.ctx = null;
		this.measureCanvas = null;
		this.measureCtx = null;
		this.sprite = null;
		this.textureSource = null;
		this.renderKey = null;
		this.textMetrics = null;
	}

	private buildRenderState(timeMs: number): CaptionRenderState | null {
		const { settings, cues, measureCtx, textMetrics: metrics } = this;

		if (!settings || !cues || !hasVisibleCaptions(settings, cues) || !measureCtx || !metrics) {
			return null;
		}

		const layout = layoutCaptionAt(cues, settings, timeMs, metrics, measureCtx);
		if (!layout) {
			return null;
		}

		const rect = getCaptionBoxRect(
			layout,
			settings,
			metrics,
			this.outputWidth,
			this.outputHeight,
		);

		return {
			key: `${layout.blockKey}:${layout.visiblePageIndex}:${layout.activeWordIndex}`,
			layout,
			metrics,
			lineHeight: rect.lineHeight,
			boxWidth: rect.width,
			boxHeight: rect.height,
			centerX: rect.centerX,
			centerY: rect.centerY,
		};
	}

	private ensureCanvas(width: number, height: number): void {
		const targetWidth = Math.max(1, Math.ceil(width));
		const targetHeight = Math.max(1, Math.ceil(height));

		if (
			this.canvas?.width === targetWidth &&
			this.canvas.height === targetHeight &&
			this.ctx &&
			this.sprite
		) {
			return;
		}

		this.canvas = document.createElement("canvas");
		this.canvas.width = targetWidth;
		this.canvas.height = targetHeight;
		this.ctx = configureHighQuality2DContext(this.canvas.getContext("2d"));

		if (!this.ctx) {
			throw new Error("Failed to create caption export canvas");
		}

		const nextTexture = Texture.from(this.canvas);
		if (this.sprite) {
			const previousTexture = this.sprite.texture;
			this.sprite.texture = nextTexture;
			this.textureSource = nextTexture.source as unknown as MutableVideoTextureSource;
			previousTexture.destroy(true);
		} else {
			this.sprite = new Sprite(nextTexture);
			this.sprite.anchor.set(0.5);
			this.container.addChild(this.sprite);
			this.textureSource = nextTexture.source as unknown as MutableVideoTextureSource;
		}
	}

	private rasterize(state: CaptionRenderState): void {
		this.ensureCanvas(state.boxWidth, state.boxHeight);

		if (!this.ctx || !this.canvas || !this.sprite) {
			return;
		}

		const ctx = this.ctx;
		const settings = this.settings;
		if (!settings) {
			return;
		}

		const { metrics } = state;
		ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
		if (settings.backgroundOpacity > 0) {
			ctx.fillStyle = captionHexToRgba(settings.backgroundColor, settings.backgroundOpacity);
			drawSquircleOnCanvas(ctx, {
				x: 0,
				y: 0,
				width: state.boxWidth,
				height: state.boxHeight,
				radius: getCaptionScaledRadius(settings.boxRadius, metrics.fontSize),
			});
			ctx.fill();
		}

		ctx.font = metrics.font;
		ctx.textAlign = "left";
		ctx.textBaseline = "middle";

		const pillMetrics = getCaptionWordPillMetrics(metrics.fontSize);

		state.layout.visibleLines.forEach((line, lineIndex) => {
			const lineY = metrics.padding.y + state.lineHeight * lineIndex + state.lineHeight / 2;
			const measuredWords = measureLineWords(ctx, line, settings, state.boxWidth);

			for (const word of measuredWords) {
				if (!word.visualState.pillBackgroundColor) continue;
				ctx.save();
				ctx.fillStyle = word.visualState.pillBackgroundColor;
				ctx.beginPath();
				ctx.roundRect(
					word.wordX - pillMetrics.padX,
					lineY - state.lineHeight / 2 - pillMetrics.padY,
					word.wordWidth + pillMetrics.padX * 2,
					state.lineHeight + pillMetrics.padY * 2,
					pillMetrics.radius,
				);
				ctx.fill();
				ctx.restore();
			}

			for (const word of measuredWords) {
				drawCaptionWordGlyph(ctx, word, lineY, settings, metrics);
			}
		});

		this.textureSource?.update();
		this.renderKey = state.key;
	}
}
