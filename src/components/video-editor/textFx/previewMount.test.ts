import { describe, expect, it } from "vitest";
import { DEFAULT_TEXT_FX } from "@/lib/scene/textFx/textFx";
import { ANIMATED_TEXT_PLAYBACK_LEAD_MS, isAnnotationMountedInPreview } from "./previewMount";

const plain = { type: "text" as const, startMs: 1000, endMs: 2000 };
const animated = { ...plain, textFx: { ...DEFAULT_TEXT_FX, animationIn: "fade" as const } };

describe("isAnnotationMountedInPreview", () => {
	it("mounts every annotation inside its span, playing or not", () => {
		for (const region of [plain, animated]) {
			for (const playing of [false, true]) {
				expect(isAnnotationMountedInPreview(region, 1000, playing)).toBe(true);
				expect(isAnnotationMountedInPreview(region, 2000, playing)).toBe(true);
				expect(isAnnotationMountedInPreview(region, 2001, playing)).toBe(false);
			}
		}
	});

	it("mounts animated text one throttled commit early while playing only", () => {
		const early = 1000 - ANIMATED_TEXT_PLAYBACK_LEAD_MS;
		expect(isAnnotationMountedInPreview(animated, early, true)).toBe(true);
		expect(isAnnotationMountedInPreview(animated, early - 1, true)).toBe(false);
		expect(isAnnotationMountedInPreview(animated, early, false)).toBe(false);
	});

	it("keeps plain text and other annotations on their exact span", () => {
		expect(isAnnotationMountedInPreview(plain, 990, true)).toBe(false);
		expect(isAnnotationMountedInPreview({ ...animated, type: "image" }, 990, true)).toBe(false);
	});
});
