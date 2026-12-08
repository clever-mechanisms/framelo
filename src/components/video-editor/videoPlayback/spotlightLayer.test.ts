import { describe, expect, it } from "vitest";
import { createAnnotationMask, prepareAnnotationMasks } from "@/lib/scene/frame/annotationMask";
import { getMaskFrameGeometry } from "@/lib/scene/frame/maskPass";
import { type AnnotationRegion, DEFAULT_ANNOTATION_STYLE } from "@/lib/scene/model/annotations";
import { getSpotlightBoxStyle } from "./spotlightLayer";

function region(overrides: Partial<AnnotationRegion>): AnnotationRegion {
	return {
		id: "mask",
		startMs: 0,
		endMs: 1000,
		type: "blur",
		content: "",
		position: { x: 10, y: 10 },
		size: { width: 20, height: 20 },
		style: { ...DEFAULT_ANNOTATION_STYLE },
		zIndex: 1,
		...overrides,
	};
}

const GEOMETRY = getMaskFrameGeometry(
	{ width: 1920, height: 1080 },
	{ x: 0, y: 0, width: 1920, height: 1080 },
	{ appliedScale: 1, x: 0, y: 0 },
);

describe("preview spotlight", () => {
	it("dims outside the box by darkness times strength", () => {
		const [spotlight] = prepareAnnotationMasks(
			[region({ mask: { ...createAnnotationMask("spotlight"), darkness: 0.6, fadeMs: 0 } })],
			500,
			GEOMETRY,
		);
		expect(getSpotlightBoxStyle(spotlight, { width: 1920, height: 1080 })).toEqual({
			left: "192px",
			top: "108px",
			width: "384px",
			height: "216px",
			boxShadow: "0 0 0 3300px rgba(0, 0, 0, 0.6)",
		});
	});

	it("draws nothing for pixel masks or a faded-out spotlight", () => {
		const [pixelate, faded] = prepareAnnotationMasks(
			[
				region({ id: "p", mask: createAnnotationMask("pixelate") }),
				region({ id: "s", zIndex: 2, mask: createAnnotationMask("spotlight") }),
			],
			0,
			GEOMETRY,
		);
		expect(getSpotlightBoxStyle(pixelate, { width: 1920, height: 1080 })).toBeNull();
		expect(getSpotlightBoxStyle(faded, { width: 1920, height: 1080 })).toBeNull();
	});
});
