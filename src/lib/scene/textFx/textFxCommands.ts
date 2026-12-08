import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import { type AnnotationTextFx, applyTextPreset, patchTextFx, TEXT_PRESETS } from "./textFx";

/** Apply an fx change; drops `textFx` once it is neutral so the plain renderer takes over again. */
export function patchRegionTextFx(
	region: AnnotationRegion,
	patch: Partial<AnnotationTextFx>,
): AnnotationRegion {
	const { textFx: _previous, ...rest } = region;
	const textFx = patchTextFx(region.textFx, patch);
	return textFx ? { ...rest, textFx } : rest;
}

/** Apply a title preset by id (unknown ids leave the region unchanged). */
export function applyTextPresetToRegion(
	region: AnnotationRegion,
	presetId: string,
): AnnotationRegion {
	const preset = TEXT_PRESETS.find((candidate) => candidate.id === presetId);
	if (!preset) return region;
	const { textFx: _previous, ...rest } = region;
	const { textFx, ...look } = applyTextPreset(region, preset);
	return textFx ? { ...rest, ...look, textFx } : { ...rest, ...look };
}
