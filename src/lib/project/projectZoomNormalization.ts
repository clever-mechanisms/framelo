import { DEFAULT_ZOOM_DEPTH, type ZoomRegion } from "@/lib/scene/model/zoom";
import { clamp, finiteOr, isFiniteNumber } from "@/lib/valueNormalization";

const ZOOM_DEPTHS: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, 6]);
const ZOOM_OUTCOMES = new Set([
	"none",
	"localNearClick",
	"localRemoteResult",
	"fullScreenTransition",
]);

function normalizeZoomTargetRect(rect: ZoomRegion["targetRect"]): ZoomRegion["targetRect"] {
	if (!rect) return undefined;
	const x = clamp(finiteOr(rect.x, 0), 0, 1);
	const y = clamp(finiteOr(rect.y, 0), 0, 1);
	const width = clamp(finiteOr(rect.width, 0), 0, 1 - x);
	const height = clamp(finiteOr(rect.height, 0), 0, 1 - y);
	return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

export function normalizePersistedZoomRegion(
	region: ZoomRegion,
	span: { startMs: number; endMs: number },
): ZoomRegion {
	const scale = isFiniteNumber(region.scale) ? clamp(region.scale, 1.1, 5) : undefined;
	const source =
		region.source === "manual" || region.source === "auto" ? region.source : undefined;
	const visualOutcome =
		region.visualOutcome && ZOOM_OUTCOMES.has(region.visualOutcome)
			? region.visualOutcome
			: undefined;
	return {
		id: region.id,
		...span,
		depth: ZOOM_DEPTHS.has(region.depth) ? region.depth : DEFAULT_ZOOM_DEPTH,
		...(scale !== undefined ? { scale } : {}),
		focus: {
			cx: clamp(finiteOr(region.focus?.cx, 0.5), 0, 1),
			cy: clamp(finiteOr(region.focus?.cy, 0.5), 0, 1),
		},
		mode: region.mode === "auto" || region.mode === "manual" ? region.mode : undefined,
		...(source ? { source } : {}),
		...(visualOutcome ? { visualOutcome } : {}),
		...(region.targetRect ? { targetRect: normalizeZoomTargetRect(region.targetRect) } : {}),
	};
}
