import type { Graphics } from "pixi.js";
import {
	type CursorClickEffectStyle,
	type CursorTelemetryPoint,
	normalizeCursorClickEffectColor,
} from "@/lib/scene/model/cursor";
import {
	type CursorViewportRect,
	type ProjectedCursorPosition,
	projectCursorPositionToViewport,
} from "@/lib/scene/model/cursorViewport";
import type { CursorRenderConfig } from "./cursorRenderConfig";

// Click effects drawn around the cursor: ripple, spotlight and echo rings.

/** The click sample projected into `viewport`, or null without a click. */
export function projectClickSample(
	clickSample: CursorTelemetryPoint | null,
	viewport: CursorViewportRect,
): ProjectedCursorPosition | null {
	return clickSample ? projectCursorPositionToViewport(clickSample, viewport.sourceCrop) : null;
}

/** Whether a click ripple is still animating at a click inside the viewport. */
export function isClickEffectVisible(
	clickEffect: CursorClickEffectStyle,
	clickProgress: number,
	projectedClickSample: ProjectedCursorPosition | null,
) {
	return clickEffect !== "none" && clickProgress > 0 && Boolean(projectedClickSample?.visible);
}

function getClickEffectColor(clickEffectColor: string) {
	const normalized = normalizeCursorClickEffectColor(clickEffectColor);
	return Number.parseInt(normalized.slice(1), 16);
}

function getExtensionStyleRippleMetrics(
	cursorSize: number,
	clickProgress: number,
	effectScale: number,
	effectOpacity: number,
) {
	const eased = 1 - Math.pow(clickProgress, 3);
	const fade = Math.pow(clickProgress, 3);

	return {
		radius: Math.max(0.5, eased * cursorSize * 1.95 * effectScale),
		alpha: Math.max(0, Math.min(1, fade * 0.6 * effectOpacity)),
		strokeWidth: Math.max(1, 2 * fade),
	};
}

/** The click-effect settings of a cursor render config. */
type ClickEffectStyleConfig = Pick<
	CursorRenderConfig,
	"clickEffect" | "clickEffectScale" | "clickEffectOpacity" | "clickEffectColor"
>;

export function drawClickEffectGraphics(
	graphics: Graphics,
	style: ClickEffectStyleConfig,
	px: number,
	py: number,
	cursorSize: number,
	clickProgress: number,
) {
	graphics.clear();
	const effect = style.clickEffect;
	if (effect === "none" || clickProgress <= 0) {
		return;
	}

	const effectScale = style.clickEffectScale;
	const effectOpacity = style.clickEffectOpacity;
	const reveal = 1 - clickProgress;
	const alpha = clickProgress * effectOpacity;
	const color = getClickEffectColor(style.clickEffectColor);
	const baseRadius = Math.max(12, cursorSize * 0.55 * effectScale);
	const strokeWidth = Math.max(2, cursorSize * 0.08);

	if (effect === "ripple") {
		const ripple = getExtensionStyleRippleMetrics(
			cursorSize,
			clickProgress,
			effectScale,
			effectOpacity,
		);
		graphics.circle(px, py, ripple.radius);
		graphics.stroke({ width: ripple.strokeWidth, color, alpha: ripple.alpha });
		return;
	}

	if (effect === "spotlight") {
		const glowRadius = baseRadius + reveal * cursorSize * effectScale;
		const innerRadius = Math.max(baseRadius * 0.72, glowRadius * 0.76);
		graphics.circle(px, py, glowRadius);
		graphics.stroke({ width: Math.max(1.25, strokeWidth * 0.68), color, alpha: alpha * 0.28 });
		graphics.circle(px, py, innerRadius);
		graphics.stroke({ width: Math.max(1.5, strokeWidth * 0.75), color, alpha: alpha * 0.5 });
		return;
	}

	const echoOuterRadius = baseRadius + reveal * cursorSize * 1.22 * effectScale;
	const echoInnerRadius = Math.max(baseRadius * 0.58, echoOuterRadius * 0.62);
	graphics.circle(px, py, echoOuterRadius);
	graphics.stroke({ width: strokeWidth, color, alpha: alpha * 0.72 });
	graphics.circle(px, py, echoInnerRadius);
	graphics.stroke({ width: Math.max(1.4, strokeWidth * 0.72), color, alpha: alpha * 0.42 });
	graphics.circle(px, py, Math.max(3, baseRadius * 0.18));
	graphics.fill({ color, alpha: alpha * 0.14 });
}
