import { getSpotlightDim, type PreparedMask } from "@/lib/scene/frame/annotationMask";

/**
 * Inline style of one preview spotlight: a transparent box whose spread shadow dims everything
 * outside it by `darkness * opacity`, which is what export's `renderSpotlightMasks` paints
 * (black at that alpha over the frame, a sharp hole for the rectangle).
 */
export function getSpotlightBoxStyle(
	mask: PreparedMask,
	frame: { width: number; height: number },
): { left: string; top: string; width: string; height: string; boxShadow: string } | null {
	const dim = getSpotlightDim(mask);
	if (mask.effect !== "spotlight" || dim <= 0) return null;
	// Enough spread to reach every frame edge from wherever the (camera-moved) box is.
	const spread = Math.ceil(
		frame.width + frame.height + Math.abs(mask.rect.x) + Math.abs(mask.rect.y),
	);
	return {
		left: `${mask.rect.x}px`,
		top: `${mask.rect.y}px`,
		width: `${mask.rect.width}px`,
		height: `${mask.rect.height}px`,
		boxShadow: `0 0 0 ${spread}px rgba(0, 0, 0, ${dim})`,
	};
}

/**
 * Draws this frame's spotlights into `layer` (absolutely positioned over the preview frame,
 * above the recording and camera bubble, below annotations and captions). Called from the
 * preview ticker, so moving spotlights update every frame without a React render.
 */
export function syncSpotlightLayer(
	layer: HTMLElement | null,
	masks: readonly PreparedMask[],
	frame: { width: number; height: number },
): void {
	if (!layer) return;
	const styles = masks
		.map((mask) => getSpotlightBoxStyle(mask, frame))
		.filter((style): style is NonNullable<typeof style> => style !== null);
	while (layer.childElementCount > styles.length) {
		layer.lastElementChild?.remove();
	}
	while (layer.childElementCount < styles.length) {
		const box = layer.ownerDocument.createElement("div");
		box.style.position = "absolute";
		box.style.pointerEvents = "none";
		layer.appendChild(box);
	}
	styles.forEach((style, index) => {
		const box = layer.children[index] as HTMLElement;
		box.style.left = style.left;
		box.style.top = style.top;
		box.style.width = style.width;
		box.style.height = style.height;
		box.style.boxShadow = style.boxShadow;
	});
}
