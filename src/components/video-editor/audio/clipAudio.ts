import type { ClipRegion } from "@/lib/scene/model/clips";

export function isClipMutedById(clipId: string | null, clipRegions: ClipRegion[]): boolean {
	if (!clipId) return false;
	return clipRegions.find((clip) => clip.id === clipId)?.muted ?? false;
}
