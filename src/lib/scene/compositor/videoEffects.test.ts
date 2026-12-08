import type { Filter } from "pixi.js";
import { describe, expect, it } from "vitest";
import { buildVideoEffectsFilters } from "./videoEffects";

const filter = (name: string) => ({ name }) as unknown as Filter;

describe("buildVideoEffectsFilters", () => {
	it("chains the blurs, then the masks, then the grade", () => {
		const motion = filter("motion");
		const zoom = filter("zoom");
		const masks = [filter("pixelate"), filter("blur")];
		const grade = filter("grade");

		expect(buildVideoEffectsFilters(motion, zoom, masks, grade)).toEqual([
			motion,
			zoom,
			...masks,
			grade,
		]);
		expect(buildVideoEffectsFilters(null, zoom, [], grade)).toEqual([zoom, grade]);
	});

	it("returns null when every filter is off", () => {
		expect(buildVideoEffectsFilters(null, null, [], null)).toBeNull();
	});
});
