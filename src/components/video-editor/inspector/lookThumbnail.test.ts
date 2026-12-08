import { describe, expect, it } from "vitest";
import { applyColorGradePreset, DEFAULT_COLOR_GRADE } from "@/lib/scene/frame/colorGrade";
import { DEFAULT_FRAME_BORDER, DEFAULT_FRAME_SHADOW } from "@/lib/scene/frame/frameStyle";
import {
	getLookThumbnailBorder,
	getLookThumbnailRecordingFill,
	getLookThumbnailShadow,
} from "./lookThumbnail";

function gradientColors(fill: string | null) {
	return Array.from(fill?.matchAll(/rgb\((\d+) (\d+) (\d+)\)/g) ?? [], (match) =>
		match.slice(1, 4).map(Number),
	);
}

describe("saved look thumbnails", () => {
	it("draw the plain slider shadow at the default shadow detail, as before", () => {
		for (const intensity of [0.2, 0.5, 0.8, 1]) {
			expect(getLookThumbnailShadow(intensity, undefined)).toBe(
				`0 ${0.5 + intensity}px ${1 + intensity * 3}px rgb(0 0 0 / ${0.15 + intensity * 0.3})`,
			);
			expect(getLookThumbnailShadow(intensity, DEFAULT_FRAME_SHADOW)).toBe(
				getLookThumbnailShadow(intensity, undefined),
			);
		}
		expect(getLookThumbnailShadow(0, { size: 2, opacity: 2, blur: 2 })).toBeNull();
	});

	it("scale the shadow by its detail like the real shadow", () => {
		expect(getLookThumbnailShadow(1, { size: 2, opacity: 0.5, blur: 1.5 })).toBe(
			`0 3px 12px rgb(0 0 0 / ${(0.15 + 0.3) * 0.5})`,
		);
		expect(getLookThumbnailShadow(1, { size: 1, opacity: 2, blur: 1 })).toBe(
			`0 1.5px 4px rgb(0 0 0 / ${(0.15 + 0.3) * 2})`,
		);
	});

	it("ring the recording with a visible border only", () => {
		expect(getLookThumbnailBorder(undefined)).toBeNull();
		expect(getLookThumbnailBorder(DEFAULT_FRAME_BORDER)).toBeNull();
		expect(
			getLookThumbnailBorder({ ...DEFAULT_FRAME_BORDER, enabled: true, opacity: 0 }),
		).toBeNull();
		expect(
			getLookThumbnailBorder({ enabled: true, width: 2, color: "#336699", opacity: 0.5 }),
		).toBe("0 0 0 1px rgb(51 102 153 / 0.5)");
		expect(
			getLookThumbnailBorder({ enabled: true, width: 10, color: "#ff0000", opacity: 1 }),
		).toBe("0 0 0 2px rgb(255 0 0 / 1)");
	});

	it("keep the white recording without a grade", () => {
		expect(getLookThumbnailRecordingFill(undefined)).toBeNull();
		expect(getLookThumbnailRecordingFill(DEFAULT_COLOR_GRADE)).toBeNull();
		expect(
			getLookThumbnailRecordingFill({ ...applyColorGradePreset("golden"), intensity: 0 }),
		).toBeNull();
	});

	it("show the sample scene through the look's grade", () => {
		const ungraded = [
			[0x60, 0xa5, 0xfa],
			[0xe2, 0xe8, 0xf0],
			[0xfb, 0x92, 0x3c],
			[0x1e, 0x29, 0x3b],
		];
		// Noir is fully desaturated.
		const noir = gradientColors(getLookThumbnailRecordingFill(applyColorGradePreset("noir")));
		expect(noir).toHaveLength(4);
		for (const [red, green, blue] of noir) {
			expect(red).toBe(green);
			expect(green).toBe(blue);
		}
		// Warm pushes red up and blue down against the ungraded scene.
		const warm = gradientColors(getLookThumbnailRecordingFill(applyColorGradePreset("golden")));
		expect(warm).toHaveLength(4);
		const balance = (colors: number[][]) =>
			colors.reduce((sum, [red, , blue]) => sum + red - blue, 0);
		expect(balance(warm)).toBeGreaterThan(balance(ungraded));
	});
});
