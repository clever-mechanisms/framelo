import { BlurFilter, Container, Graphics, Sprite, Texture } from "pixi.js";
import { MotionBlurFilter } from "pixi-filters/motion-blur";
import {
	type CursorClickEffectStyle,
	type CursorStyle,
	type CursorTelemetryPoint,
	normalizeCursorClickEffectColor,
} from "@/lib/scene/model/cursor";
import { interpolateCursorPosition } from "@/lib/scene/model/cursorPosition";
import {
	type CursorViewportRect,
	projectCursorPositionToViewport,
} from "@/lib/scene/model/cursorViewport";
import { clamp } from "@/lib/valueNormalization";
import { computeDirectionalMotionBlur } from "../camera/cameraMotionBlur";
import { computeCursorFrameBlur } from "../camera/frameMotionSample";
import {
	type CursorSpringTuning,
	createSpringState,
	getCursorSpringConfig,
	resetSpringState,
	stepSpringValue,
} from "../camera/motionSmoothing";
import { findCursorAsset, type LoadedCursorAsset } from "./cursorAssets";
import {
	drawClickEffectGraphics,
	isClickEffectVisible,
	projectClickSample,
} from "./cursorClickEffects";
import { type CursorRenderConfig, DEFAULT_CURSOR_CONFIG } from "./cursorRenderConfig";
import { getCursorVisualState } from "./cursorSampling";
import { getCursorViewportScale } from "./cursorScale";
import { computeCursorSwayRotation } from "./cursorSway";
import {
	getCursorIdleOpacity,
	getCursorPressScale,
	normalizeCursorHideWhenIdleDelayMs,
} from "./cursorVisibility";
import { SmoothedCursorState } from "./smoothedCursorState";
import { getCursorStyleSizeMultiplier } from "./uploadedCursorAssets";

// The cursor layer of the Pixi scene (preview and export): the cursor sprite and its
// shadow, click effects, sway and motion blur.

// Keep the cursor visually responsive while sharing the camera's frame-rate
// normalization, kernel, and directional offset formula.
const CURSOR_DIRECTIONAL_BLUR_STRENGTH = 2;
const CURSOR_TIME_DISCONTINUITY_MS = 100;
const CURSOR_SWAY_SMOOTHING_MULTIPLIER = 0.7;
const CURSOR_SWAY_SMOOTHING_OFFSET = 0.18;
const CURSOR_SHADOW_COLOR = 0x000000;
const CURSOR_SHADOW_ALPHA = 0.35;
const CURSOR_SHADOW_OFFSET_X = 0;
const CURSOR_SHADOW_OFFSET_Y = 2;
const CURSOR_SHADOW_BLUR = 3;
const CURSOR_SHADOW_PADDING = 12;

function getCursorSwaySpringConfig(smoothingFactor: number, springTuning: CursorSpringTuning) {
	const baseConfig = getCursorSpringConfig(
		Math.min(
			2,
			Math.max(
				0.15,
				smoothingFactor * CURSOR_SWAY_SMOOTHING_MULTIPLIER + CURSOR_SWAY_SMOOTHING_OFFSET,
			),
		),
		springTuning,
	);

	return {
		...baseConfig,
		damping: baseConfig.damping * 0.9,
		mass: Math.max(0.55, baseConfig.mass * 0.8),
		restDelta: 0.0005,
		restSpeed: 0.02,
	};
}

export class PixiCursorOverlay {
	public readonly container: Container;
	private readonly clickRingGraphics: Graphics;
	// One sprite pair for every style and cursor type: only one cursor is visible at a
	// time, so each frame swaps in the texture of the asset it shows.
	private readonly cursorShadowSprite: Sprite;
	private readonly cursorShadowFilter: BlurFilter;
	private readonly cursorSprite: Sprite;
	private readonly cursorMotionBlurFilter: MotionBlurFilter;
	private readonly state: SmoothedCursorState;
	private readonly config: CursorRenderConfig;
	private lastRenderedPoint: { px: number; py: number } | null = null;
	private lastRenderedTimeMs: number | null = null;
	private swayRotation = 0;
	private readonly swaySpring = createSpringState(0);

	constructor(config: Partial<CursorRenderConfig> = {}) {
		this.config = {
			...DEFAULT_CURSOR_CONFIG,
			...config,
			springTuning: {
				...DEFAULT_CURSOR_CONFIG.springTuning,
				...config.springTuning,
			},
		};
		this.state = new SmoothedCursorState(this.config);

		this.container = new Container();
		this.container.label = "cursor-overlay";

		this.clickRingGraphics = new Graphics();
		this.cursorShadowSprite = new Sprite(Texture.EMPTY);
		this.cursorShadowSprite.visible = false;
		this.cursorShadowSprite.roundPixels = true;
		this.cursorShadowSprite.tint = CURSOR_SHADOW_COLOR;
		this.cursorShadowSprite.alpha = CURSOR_SHADOW_ALPHA;
		this.cursorShadowFilter = new BlurFilter();
		this.cursorShadowFilter.blur = CURSOR_SHADOW_BLUR;
		this.cursorShadowFilter.quality = 4;
		this.cursorShadowFilter.padding = CURSOR_SHADOW_PADDING;
		this.cursorShadowSprite.filters = [this.cursorShadowFilter];

		this.cursorSprite = new Sprite(Texture.EMPTY);
		this.cursorSprite.visible = false;
		this.cursorSprite.roundPixels = true;

		this.cursorMotionBlurFilter = new MotionBlurFilter({
			velocity: { x: 0, y: 0 },
			kernelSize: 5,
			offset: 0,
		});
		this.container.filters = null;

		this.container.addChild(this.clickRingGraphics, this.cursorShadowSprite, this.cursorSprite);
		this.setMotionBlur(this.config.motionBlur);
		this.setStyle(this.config.style);
	}

	setDotRadius(dotRadius: number) {
		this.config.dotRadius = dotRadius;
	}

	setSmoothingFactor(smoothingFactor: number) {
		this.config.smoothingFactor = smoothingFactor;
		this.state.setSmoothingFactor(smoothingFactor);
	}

	setSpringTuning(springTuning: CursorSpringTuning) {
		this.config.springTuning = {
			...DEFAULT_CURSOR_CONFIG.springTuning,
			...springTuning,
		};
		this.state.setSpringTuning(this.config.springTuning);
	}

	setMotionBlur(motionBlur: number) {
		this.config.motionBlur = Math.max(0, motionBlur);
		this.container.filters = this.config.motionBlur > 0 ? [this.cursorMotionBlurFilter] : null;
		if (this.config.motionBlur <= 0) {
			this.cursorMotionBlurFilter.velocity = { x: 0, y: 0 };
			this.cursorMotionBlurFilter.kernelSize = 5;
			this.cursorMotionBlurFilter.offset = 0;
		}
	}

	setFilterResolution(resolution: number) {
		this.cursorMotionBlurFilter.resolution = Math.max(1, resolution);
	}

	setClickBounce(clickBounce: number) {
		this.config.clickBounce = Math.max(0, clickBounce);
	}

	setClickEffect(clickEffect: CursorClickEffectStyle) {
		this.config.clickEffect = clickEffect;
	}

	setClickEffectColor(clickEffectColor: string) {
		this.config.clickEffectColor = normalizeCursorClickEffectColor(clickEffectColor);
	}

	setClickEffectScale(clickEffectScale: number) {
		this.config.clickEffectScale = clamp(clickEffectScale, 0.5, 2);
	}

	setClickEffectOpacity(clickEffectOpacity: number) {
		this.config.clickEffectOpacity = clamp(clickEffectOpacity, 0, 1);
	}

	setClickEffectDurationMs(clickEffectDurationMs: number) {
		this.config.clickEffectDurationMs = clamp(clickEffectDurationMs, 120, 1200);
	}

	setClickBounceDuration(clickBounceDuration: number) {
		this.config.clickBounceDuration = clamp(clickBounceDuration, 60, 500);
	}

	setSway(sway: number) {
		this.config.sway = clamp(sway, 0, 2);
	}

	setPressShrink(pressShrink: boolean) {
		this.config.pressShrink = pressShrink;
	}

	setHideWhenIdle(hideWhenIdle: boolean, hideWhenIdleDelayMs: number) {
		this.config.hideWhenIdle = hideWhenIdle;
		this.config.hideWhenIdleDelayMs = normalizeCursorHideWhenIdleDelayMs(hideWhenIdleDelayMs);
	}

	/**
	 * Selects the cursor style. Load its assets first with `preloadCursorAssets(style)`;
	 * until they are loaded the cursor sprite stays hidden.
	 */
	setStyle(style: CursorStyle) {
		this.config.style = style;
		const asset = findCursorAsset(style, "arrow");
		if (asset) {
			this.applyCursorAsset(asset);
		}
	}

	private applyCursorAsset(asset: LoadedCursorAsset) {
		this.cursorShadowSprite.texture = asset.texture;
		this.cursorShadowSprite.anchor.set(asset.anchorX, asset.anchorY);
		this.cursorSprite.texture = asset.texture;
		this.cursorSprite.anchor.set(asset.anchorX, asset.anchorY);
	}

	private hideCursorSprites() {
		this.cursorShadowSprite.visible = false;
		this.cursorSprite.visible = false;
	}

	update(
		samples: CursorTelemetryPoint[],
		timeMs: number,
		viewport: CursorViewportRect,
		visible: boolean,
		freeze = false,
		previousFrameTimeMs?: number | null,
	): void {
		if (samples.length === 0 || viewport.width <= 0 || viewport.height <= 0) {
			this.hideOverlay();
			return;
		}

		const target = interpolateCursorPosition(samples, timeMs);
		if (!target) {
			this.container.visible = false;
			this.clickRingGraphics.clear();
			return;
		}

		const projectedTarget = projectCursorPositionToViewport(target, viewport.sourceCrop);

		const h =
			this.config.dotRadius *
			getCursorViewportScale(viewport.width, this.config.minViewportScale);
		const { cursorType, clickSample, clickBounceProgress, clickProgress } =
			getCursorVisualState(
				samples,
				timeMs,
				this.config.clickBounceDuration,
				this.config.clickEffectDurationMs,
			);
		const projectedClickSample = projectClickSample(clickSample, viewport);
		const clickAnchor = projectedClickSample?.visible ? projectedClickSample : projectedTarget;
		let clickEffectPx = viewport.x + clickAnchor.cx * viewport.width;
		let clickEffectPy = viewport.y + clickAnchor.cy * viewport.height;
		const shouldShowCursorSprite = visible && projectedTarget.visible;
		const shouldDrawClickEffect = isClickEffectVisible(
			this.config.clickEffect,
			clickProgress,
			projectedClickSample,
		);

		if (!shouldShowCursorSprite && !shouldDrawClickEffect) {
			this.hideOverlay();
			return;
		}

		this.container.visible = true;

		const wasHoldingFreeze = this.state.isHoldingFreeze;
		let px = viewport.x + projectedTarget.cx * viewport.width;
		let py = viewport.y + projectedTarget.cy * viewport.height;
		let shouldFreezeCursorMotion = true;

		if (shouldShowCursorSprite) {
			shouldFreezeCursorMotion = this.stepSmoothedCursor(
				samples,
				timeMs,
				viewport,
				projectedTarget,
				freeze,
			);
			px = viewport.x + this.state.x * viewport.width;
			py = viewport.y + this.state.y * viewport.height;
			// Like Cap, a click during the end freeze ripples where the cursor stopped.
			if (this.state.isHoldingFreeze && clickSample?.freezeStartMs !== undefined) {
				clickEffectPx = px;
				clickEffectPy = py;
			}
		} else {
			this.hideCursorSprites();
		}

		const bounceScale = Math.max(
			0.72,
			1 - Math.sin(clickBounceProgress * Math.PI) * (0.08 * this.config.clickBounce),
		);
		const scaledH = h * getCursorStyleSizeMultiplier(this.config.style);
		const swayRotation = this.resolveCursorSway(
			wasHoldingFreeze,
			px,
			py,
			timeMs,
			shouldFreezeCursorMotion,
		);

		drawClickEffectGraphics(
			this.clickRingGraphics,
			this.config,
			clickEffectPx,
			clickEffectPy,
			scaledH,
			clickProgress,
		);

		const asset = shouldShowCursorSprite
			? findCursorAsset(this.config.style, cursorType)
			: null;
		this.showCursorSprite(asset, samples, timeMs, scaledH * bounceScale, px, py, swayRotation);

		if (shouldFreezeCursorMotion) {
			this.applyFrozenCursorMotionBlur(samples, timeMs, previousFrameTimeMs, viewport);
		} else {
			this.applyLiveCursorMotionBlur(px, py, timeMs);
		}
		this.lastRenderedPoint = shouldShowCursorSprite ? { px, py } : null;
		this.lastRenderedTimeMs = timeMs;
	}

	/** Hides the whole overlay and forgets the motion state (sway, blur, last point). */
	private hideOverlay() {
		this.container.visible = false;
		this.clickRingGraphics.clear();
		this.hideCursorSprites();
		this.lastRenderedPoint = null;
		this.lastRenderedTimeMs = null;
		this.swayRotation = 0;
		resetSpringState(this.swaySpring, 0);
		this.cursorMotionBlurFilter.velocity = { x: 0, y: 0 };
	}

	/**
	 * Moves the smoothed cursor toward `projectedTarget`: it snaps on a freeze or a time
	 * jump and springs otherwise. Returns whether the cursor motion is frozen this frame.
	 */
	private stepSmoothedCursor(
		samples: CursorTelemetryPoint[],
		timeMs: number,
		viewport: CursorViewportRect,
		projectedTarget: { cx: number; cy: number },
		freeze: boolean,
	): boolean {
		const sameFrameTime =
			this.lastRenderedTimeMs !== null && Math.abs(this.lastRenderedTimeMs - timeMs) < 0.0001;
		const hasTimeDiscontinuity =
			this.lastRenderedTimeMs !== null &&
			Math.abs(timeMs - this.lastRenderedTimeMs) > CURSOR_TIME_DISCONTINUITY_MS;
		const shouldFreezeCursorMotion = freeze || hasTimeDiscontinuity;
		const motion = { samples, sourceCrop: viewport.sourceCrop };

		if (shouldFreezeCursorMotion) {
			if (!sameFrameTime || !this.lastRenderedPoint) {
				this.state.snap(projectedTarget.cx, projectedTarget.cy, timeMs, motion);
			}
		} else {
			this.state.update(projectedTarget.cx, projectedTarget.cy, timeMs, motion);
		}
		return shouldFreezeCursorMotion;
	}

	/** The sway holds its tilt through the end freeze too, as Cap's does. */
	private resolveCursorSway(
		wasHoldingFreeze: boolean,
		px: number,
		py: number,
		timeMs: number,
		freeze: boolean,
	) {
		if (wasHoldingFreeze && this.state.isHoldingFreeze) {
			return this.swayRotation;
		}
		return this.updateCursorSway(px, py, timeMs, freeze);
	}

	/**
	 * Shows the cursor sprite (and its shadow) for `asset`, `baseHeight` before press
	 * shrink; hides both without an asset.
	 */
	private showCursorSprite(
		asset: LoadedCursorAsset | null,
		samples: CursorTelemetryPoint[],
		timeMs: number,
		baseHeight: number,
		px: number,
		py: number,
		swayRotation: number,
	) {
		if (!asset) {
			this.hideCursorSprites();
			return;
		}
		const pressScale = this.config.pressShrink ? getCursorPressScale(samples, timeMs) : 1;
		const idleOpacity = this.config.hideWhenIdle
			? getCursorIdleOpacity(samples, timeMs, this.config.hideWhenIdleDelayMs)
			: 1;
		const cursorHeight = baseHeight * pressScale;
		const cursorWidth = cursorHeight * asset.aspectRatio;
		this.applyCursorAsset(asset);

		// The figma cursor carries its own shadow.
		const showShadow = this.config.style !== "figma";
		this.cursorShadowSprite.visible = showShadow;
		if (showShadow) {
			this.cursorShadowSprite.alpha = CURSOR_SHADOW_ALPHA * idleOpacity;
			this.cursorShadowSprite.height = cursorHeight;
			this.cursorShadowSprite.width = cursorWidth;
			this.cursorShadowSprite.position.set(
				px + CURSOR_SHADOW_OFFSET_X,
				py + CURSOR_SHADOW_OFFSET_Y,
			);
			this.cursorShadowSprite.rotation = swayRotation;
		}

		this.cursorSprite.visible = true;
		this.cursorSprite.alpha = this.config.dotAlpha * idleOpacity;
		this.cursorSprite.height = cursorHeight;
		this.cursorSprite.width = cursorWidth;
		this.cursorSprite.position.set(px, py);
		this.cursorSprite.rotation = swayRotation;
	}

	/**
	 * Blurs a frozen cursor (export frames, seeks) along its telemetry path between the
	 * previous and current frame; without a previous frame time it gets no blur.
	 */
	private applyFrozenCursorMotionBlur(
		samples: CursorTelemetryPoint[],
		timeMs: number,
		previousFrameTimeMs: number | null | undefined,
		viewport: CursorViewportRect,
	) {
		if (previousFrameTimeMs === undefined) {
			this.clearCursorMotionBlur();
			return;
		}
		const blur = computeCursorFrameBlur(
			samples,
			timeMs,
			previousFrameTimeMs,
			viewport,
			this.config.motionBlur,
			CURSOR_DIRECTIONAL_BLUR_STRENGTH,
		);
		this.cursorMotionBlurFilter.velocity = blur.velocity;
		this.cursorMotionBlurFilter.kernelSize = blur.kernelSize;
		this.cursorMotionBlurFilter.offset = blur.offset;
	}

	private updateCursorSway(px: number, py: number, timeMs: number, freeze: boolean) {
		const deltaMs =
			this.lastRenderedTimeMs === null || freeze
				? 1000 / 60
				: Math.max(1, timeMs - this.lastRenderedTimeMs);
		const targetRotation =
			!freeze && this.lastRenderedPoint && this.lastRenderedTimeMs !== null
				? computeCursorSwayRotation(
						px - this.lastRenderedPoint.px,
						py - this.lastRenderedPoint.py,
						timeMs - this.lastRenderedTimeMs,
						this.config.sway,
					)
				: 0;

		this.swayRotation = stepSpringValue(
			this.swaySpring,
			targetRotation,
			deltaMs,
			getCursorSwaySpringConfig(this.config.smoothingFactor, this.config.springTuning),
		);

		if (Math.abs(this.swayRotation) < 0.0001 && targetRotation === 0) {
			this.swayRotation = 0;
		}

		return this.swayRotation;
	}

	/** Blurs a live cursor along its rendered movement since the last frame. */
	private applyLiveCursorMotionBlur(px: number, py: number, timeMs: number) {
		if (
			this.config.motionBlur <= 0 ||
			!this.lastRenderedPoint ||
			this.lastRenderedTimeMs === null
		) {
			this.clearCursorMotionBlur();
			return;
		}

		const deltaMs = Math.max(1, timeMs - this.lastRenderedTimeMs);
		const dx = px - this.lastRenderedPoint.px;
		const dy = py - this.lastRenderedPoint.py;
		const blur = computeDirectionalMotionBlur(
			{ x: dx, y: dy },
			this.config.motionBlur,
			deltaMs / 1000,
			CURSOR_DIRECTIONAL_BLUR_STRENGTH,
		);

		this.cursorMotionBlurFilter.velocity = blur.velocity;
		this.cursorMotionBlurFilter.kernelSize = blur.kernelSize;
		this.cursorMotionBlurFilter.offset = blur.offset;
	}

	private clearCursorMotionBlur() {
		this.cursorMotionBlurFilter.velocity = { x: 0, y: 0 };
		this.cursorMotionBlurFilter.kernelSize = 5;
		this.cursorMotionBlurFilter.offset = 0;
	}

	reset(): void {
		this.state.reset();
		this.clickRingGraphics.clear();
		this.hideCursorSprites();
		this.cursorShadowSprite.scale.set(1);
		this.cursorSprite.scale.set(1);
		this.container.visible = false;
		this.lastRenderedPoint = null;
		this.lastRenderedTimeMs = null;
		this.swayRotation = 0;
		resetSpringState(this.swaySpring, 0);
		this.cursorMotionBlurFilter.velocity = { x: 0, y: 0 };
		this.cursorMotionBlurFilter.kernelSize = 5;
		this.cursorMotionBlurFilter.offset = 0;
	}

	destroy(): void {
		this.clickRingGraphics.destroy();
		this.cursorShadowFilter.destroy();
		this.cursorMotionBlurFilter.destroy();
		this.container.destroy({ children: true });
	}
}
