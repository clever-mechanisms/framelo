import {
	type FrameBorderSettings,
	type FrameShadowDetail,
	isFrameBorderVisible,
} from "@/lib/scene/frame/frameStyle";
import { applyShadowLayerDetail, VIDEO_SHADOW_LAYER_PROFILES } from "./shadowProfile";

const EFFECT_REFERENCE_WIDTH = 640;

export type SceneEffectMetrics = {
	viewportScale: number;
	backgroundBlurPx: number;
	backgroundOverscanPx: number;
	shadowFilter: string;
};

/**
 * Resolve CSS/canvas effect pixels from the rendered scene width.
 *
 * Preview and export render at very different pixel sizes. Treating effect
 * settings as literal pixels makes the export visibly diverge from the editor.
 * This reference width keeps the setting's appearance proportional at every
 * resolution and gives both compositors one source of truth.
 */
export function getSceneEffectMetrics({
	viewportWidth,
	backgroundBlur,
	shadowIntensity,
	shadowDetail,
}: {
	viewportWidth: number;
	backgroundBlur: number;
	shadowIntensity: number;
	/** Fine-tunes the shadow recipe; omitted means the plain slider look. */
	shadowDetail?: FrameShadowDetail | null;
}): SceneEffectMetrics {
	const scale = Math.max(1, viewportWidth) / EFFECT_REFERENCE_WIDTH;
	const blurPx = Math.max(0, backgroundBlur) * scale;
	const intensity = Math.max(0, shadowIntensity);
	const shadow = (offsetY: number, blur: number, alpha: number) =>
		`drop-shadow(0 ${offsetY * intensity * scale}px ${blur * intensity * scale}px rgba(0,0,0,${alpha * intensity}))`;

	return {
		viewportScale: scale,
		backgroundBlurPx: blurPx,
		backgroundOverscanPx: Math.ceil(blurPx * 2),
		shadowFilter:
			intensity > 0
				? applyShadowLayerDetail(VIDEO_SHADOW_LAYER_PROFILES, shadowDetail)
						.map((layer) =>
							shadow(layer.offsetScale, layer.blurScale, layer.alphaScale),
						)
						.join(" ")
				: "none",
	};
}

/** Border thickness in scene pixels, on the same reference width as the other effects; 0 when hidden. */
export function getFrameBorderPx(
	border: FrameBorderSettings | null | undefined,
	viewportWidth: number,
): number {
	if (!border || !isFrameBorderVisible(border)) return 0;
	return border.width * (Math.max(1, viewportWidth) / EFFECT_REFERENCE_WIDTH);
}
