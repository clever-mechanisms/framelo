// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/frame_chrome.rs
// (rasterize_chrome) and crates/rendering/src/lib.rs (chrome card bounds, square top corners
// under a bar, card decoration moved from the video to the chrome).

import { type Graphics, Sprite, Texture } from "pixi.js";
import { drawSquircleOnCanvas, drawSquircleOnGraphics } from "@/lib/geometry/squircle";
import {
	buildDeviceFrameSvg,
	type DeviceFrameSettings,
	deviceFrameHasTopBar,
	deviceFrameUsesCardDecoration,
	getActiveDeviceFrameStyle,
	getChromeTextureSize,
	getDeviceFrameCardRect,
} from "@/lib/scene/frame/deviceFrame";

export interface SceneShape {
	x: number;
	y: number;
	width: number;
	height: number;
	radius: number;
}

export interface DeviceFrameSceneShapes {
	/** The video content rect with its corner radius (the video mask). */
	content: SceneShape;
	/** The outer card: the content plus the chrome. Equal to `content` without a frame. */
	card: SceneShape;
	/**
	 * The silhouette that casts the shadow and carries the border, or null when the frame bakes
	 * its own shadow (MacBook). Without a frame it is the content itself.
	 */
	decoration: SceneShape | null;
	/** Bar styles butt the video flush under the bar: its top corners are square. */
	squareTopCorners: boolean;
}

/** Card, decoration and mask shapes for one layout. `content.radius` is the user's corner radius. */
export function getDeviceFrameSceneShapes(
	frame: DeviceFrameSettings | null | undefined,
	content: SceneShape,
): DeviceFrameSceneShapes {
	const style = getActiveDeviceFrameStyle(frame);
	if (style === "none") {
		return { content, card: content, decoration: content, squareTopCorners: false };
	}
	// Cap rounds the chrome card with the display rounding and draws the shadow/border around it.
	const card = { ...getDeviceFrameCardRect(style, content), radius: content.radius };
	return {
		content,
		card,
		decoration: deviceFrameUsesCardDecoration(style) ? card : null,
		squareTopCorners: deviceFrameHasTopBar(style),
	};
}

/** Draws the video mask: the rounded content, with square top corners under a bar. */
export function drawDeviceFrameVideoMask(graphics: Graphics, shapes: DeviceFrameSceneShapes): void {
	graphics.clear();
	drawSquircleOnGraphics(graphics, shapes.content);
	graphics.fill({ color: 0xffffff });
	if (shapes.squareTopCorners) {
		const { x, y, width, height } = shapes.content;
		graphics.rect(x, y, width, height / 2).fill({ color: 0xffffff });
	}
}

/**
 * Rasterizes the chrome SVG to a canvas of `width`×`height`, clipped to `clip` (texture pixels)
 * when given so the bar follows the card's rounded top corners.
 */
export async function rasterizeDeviceFrameChrome(
	svg: string,
	width: number,
	height: number,
	clip: SceneShape | null,
): Promise<HTMLCanvasElement> {
	const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
	try {
		const image = new Image();
		image.decoding = "async";
		image.src = url;
		await image.decode();
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext("2d");
		if (!ctx) throw new Error("Failed to get a 2D context for the device frame");
		ctx.imageSmoothingEnabled = true;
		ctx.imageSmoothingQuality = "high";
		ctx.drawImage(image, 0, 0, width, height);
		if (clip) {
			ctx.globalCompositeOperation = "destination-in";
			ctx.fillStyle = "#ffffff";
			drawSquircleOnCanvas(ctx, clip);
			ctx.fill();
		}
		return canvas;
	} finally {
		URL.revokeObjectURL(url);
	}
}

function releaseTexture(texture: Texture | null | undefined): void {
	if (texture && texture !== Texture.EMPTY && !texture.destroyed) texture.destroy(true);
}

/** What a chrome raster looks like, to tell whether it can stand in for another one. */
interface ChromeFit {
	style: DeviceFrameSettings["style"];
	/** Card width over height. */
	aspect: number;
	/** Content height over card height: where the bar ends. */
	contentFraction: number;
}

interface ChromeRaster {
	key: string;
	fit: ChromeFit;
	texture: Texture;
}

interface ChromePlan {
	key: string;
	fit: ChromeFit;
	width: number;
	height: number;
	contentHeightPx: number;
	clip: SceneShape | null;
}

/**
 * A raster of the same style whose card has the same proportions only scales uniformly onto
 * the new card (a resize, padding, or a theme/title/url change while the new raster decodes).
 * A different style or card shape would show the old chrome at the wrong size.
 */
function chromeFits(raster: ChromeRaster | null, fit: ChromeFit): raster is ChromeRaster {
	return (
		!!raster &&
		raster.fit.style === fit.style &&
		Math.abs(raster.fit.aspect / fit.aspect - 1) < 0.01 &&
		Math.abs(raster.fit.contentFraction - fit.contentFraction) < 0.005
	);
}

/**
 * The chrome sprite of a scene (preview or export). It sits in the camera container under the
 * video, so zoom moves it with the recording. Rasterization is async: `update` resolves once the
 * chrome on screen matches the settings and size, and `ready` is the latest such promise.
 *
 * Until a new raster lands the sprite keeps the old one only where it fits the new card
 * (`chromeFits`), and is hidden otherwise, so it never shows chrome at the wrong size. The
 * preview avoids that empty frame too: it asks `canShow` before laying out and, when the
 * chrome is not ready, keeps its previous layout and calls `prepare` instead. The new raster
 * is then staged and `onRasterized` fires, and the next layout swaps everything at once.
 */
export class DeviceFrameChrome {
	readonly sprite: Sprite;
	/** The raster on the sprite. Owned here, not by the sprite: the scene may destroy the sprite without its texture. */
	private shown: ChromeRaster | null = null;
	/** A raster prepared for a layout the scene has not applied yet. */
	private staged: ChromeRaster | null = null;
	/** The key `update` last applied: rasters for it go straight onto the sprite. */
	private committedKey: string | null = null;
	/** The key being rasterized, or the last one rasterized. */
	private requestedKey: string | null = null;
	/** A key whose raster failed while staged: the layout may go ahead without chrome. */
	private failedKey: string | null = null;
	/** Whether a layout has been applied: before that there is nothing on screen to keep. */
	private laidOut = false;
	private generation = 0;
	private pending: Promise<void> = Promise.resolve();
	private card: SceneShape | null = null;
	private destroyed = false;

	constructor(
		private readonly onRasterized?: () => void,
		/** Overridable for tests; the DOM rasterizer and Pixi textures by default. */
		private readonly deps: {
			rasterize?: typeof rasterizeDeviceFrameChrome;
			createTexture?: (canvas: HTMLCanvasElement) => Texture;
		} = {},
	) {
		this.sprite = new Sprite(Texture.EMPTY);
		this.sprite.visible = false;
	}

	get ready(): Promise<void> {
		return this.pending;
	}

	/**
	 * Whether `update` would show the right chrome for these shapes now, or none is needed, or
	 * no layout is on screen yet to keep instead.
	 */
	canShow(
		frame: DeviceFrameSettings | null | undefined,
		shapes: DeviceFrameSceneShapes,
	): boolean {
		const plan = this.plan(frame, shapes);
		if (!plan || this.destroyed || !this.laidOut) return true;
		return (
			this.staged?.key === plan.key ||
			this.failedKey === plan.key ||
			chromeFits(this.shown, plan.fit)
		);
	}

	/** Rasterizes the chrome for a layout the scene has not applied yet; the sprite stays as it is. */
	prepare(
		frame: DeviceFrameSettings | null | undefined,
		shapes: DeviceFrameSceneShapes,
	): Promise<void> {
		const plan = this.plan(frame, shapes);
		if (!plan || this.destroyed || this.canShow(frame, shapes)) return Promise.resolve();
		return this.request(frame as DeviceFrameSettings, plan);
	}

	update(
		frame: DeviceFrameSettings | null | undefined,
		shapes: DeviceFrameSceneShapes,
	): Promise<void> {
		if (this.destroyed) return Promise.resolve();
		this.laidOut = true;
		const plan = this.plan(frame, shapes);
		if (!frame || !plan) {
			this.generation += 1;
			this.requestedKey = null;
			this.committedKey = null;
			this.card = null;
			this.sprite.visible = false;
			this.pending = Promise.resolve();
			return this.pending;
		}

		this.card = shapes.card;
		this.committedKey = plan.key;
		if (this.staged?.key === plan.key) {
			this.show(this.staged);
			this.staged = null;
		} else if (this.staged) {
			releaseTexture(this.staged.texture);
			this.staged = null;
		}
		if (this.shown?.key === plan.key) {
			// Already on screen: drop any raster still in flight for another key.
			this.generation += 1;
			this.requestedKey = plan.key;
			this.placeSprite();
			this.sprite.visible = true;
			this.pending = Promise.resolve();
			return this.pending;
		}

		// Keep the old raster while the new one decodes only where it fits the new card.
		this.sprite.visible = chromeFits(this.shown, plan.fit);
		this.placeSprite();
		return this.request(frame, plan);
	}

	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		this.generation += 1;
		// The sprite may already be gone with its scene (preview unmount), which destroys children
		// but not their textures, so the chrome textures are released here either way.
		if (!this.sprite.destroyed) this.sprite.destroy({ texture: false, textureSource: false });
		releaseTexture(this.shown?.texture);
		releaseTexture(this.staged?.texture);
		this.shown = null;
		this.staged = null;
	}

	private plan(
		frame: DeviceFrameSettings | null | undefined,
		shapes: DeviceFrameSceneShapes,
	): ChromePlan | null {
		if (!frame || getActiveDeviceFrameStyle(frame) === "none") return null;
		const card = shapes.card;
		const texture = getChromeTextureSize(card.width, card.height);
		const scaleX = texture.width / Math.max(card.width, 1);
		const scaleY = texture.height / Math.max(card.height, 1);
		const contentHeightPx = shapes.content.height * scaleY;
		const clip = shapes.decoration
			? {
					x: 0,
					y: 0,
					width: texture.width,
					height: texture.height,
					radius: card.radius * Math.min(scaleX, scaleY),
				}
			: null;
		const key = JSON.stringify([
			frame.style,
			frame.theme,
			frame.url,
			frame.title,
			texture.width,
			texture.height,
			Math.round(contentHeightPx * 100),
			clip ? Math.round(clip.radius * 100) : -1,
		]);
		return {
			key,
			fit: {
				style: frame.style,
				aspect: Math.max(card.width, 1) / Math.max(card.height, 1),
				contentFraction: shapes.content.height / Math.max(card.height, 1),
			},
			width: texture.width,
			height: texture.height,
			contentHeightPx,
			clip,
		};
	}

	private request(frame: DeviceFrameSettings, plan: ChromePlan): Promise<void> {
		if (plan.key === this.requestedKey) return this.pending;
		this.requestedKey = plan.key;

		const svg = buildDeviceFrameSvg(frame, plan.width, plan.height, plan.contentHeightPx);
		if (!svg) {
			this.sprite.visible = false;
			this.pending = Promise.resolve();
			return this.pending;
		}

		const generation = ++this.generation;
		const rasterize = this.deps.rasterize ?? rasterizeDeviceFrameChrome;
		this.pending = rasterize(svg, plan.width, plan.height, plan.clip)
			.then((canvas) => {
				if (this.destroyed || generation !== this.generation) return;
				if (this.sprite.destroyed) return;
				if (this.failedKey === plan.key) this.failedKey = null;
				const raster = {
					key: plan.key,
					fit: plan.fit,
					// skipCache: a fresh canvas per raster must not pile up in Pixi's global Cache.
					texture: this.deps.createTexture?.(canvas) ?? Texture.from(canvas, true),
				};
				if (plan.key === this.committedKey) {
					this.show(raster);
					this.placeSprite();
					this.sprite.visible = true;
				} else {
					releaseTexture(this.staged?.texture);
					this.staged = raster;
				}
				this.onRasterized?.();
			})
			.catch((error) => {
				if (generation !== this.generation) return;
				// Forget the key so the next update tries again instead of keeping no chrome.
				this.requestedKey = null;
				console.warn("[DeviceFrame] Failed to rasterize the frame chrome:", error);
				// A held layout must not wait forever: let it go ahead without chrome.
				if (plan.key !== this.committedKey && !this.destroyed) {
					this.failedKey = plan.key;
					this.onRasterized?.();
				}
			});
		return this.pending;
	}

	private show(raster: ChromeRaster): void {
		const previous = this.shown;
		this.shown = raster;
		this.sprite.texture = raster.texture;
		if (previous && previous !== raster) releaseTexture(previous.texture);
	}

	private placeSprite(): void {
		const card = this.card;
		if (!card || !this.shown) return;
		this.sprite.position.set(card.x, card.y);
		this.sprite.width = card.width;
		this.sprite.height = card.height;
	}
}
