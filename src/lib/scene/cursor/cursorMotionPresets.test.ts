import { describe, expect, it } from "vitest";
import { CURSOR_MOTION_PRESETS, getMatchingCursorMotionPresetId } from "./cursorMotionPresets";

function valuesOf(presetId: keyof typeof CURSOR_MOTION_PRESETS) {
	const {
		id: _id,
		label: _label,
		zoomSmoothness: _smoothness,
		...values
	} = CURSOR_MOTION_PRESETS[presetId];
	return values;
}

describe("camera motion presets", () => {
	it("recognizes each preset from its values", () => {
		expect(getMatchingCursorMotionPresetId(valuesOf("focused"))).toBe("focused");
		expect(getMatchingCursorMotionPresetId(valuesOf("smooth"))).toBe("smooth");
	});

	it("reports no preset (Custom) once a value is changed by hand", () => {
		expect(
			getMatchingCursorMotionPresetId({ ...valuesOf("focused"), zoomInDurationMs: 210 }),
		).toBeNull();
		expect(
			getMatchingCursorMotionPresetId({
				...valuesOf("smooth"),
				cursorSpringMassMultiplier: 2,
			}),
		).toBeNull();
	});
});
