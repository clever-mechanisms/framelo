import { describe, expect, it, vi } from "vitest";
import { CURSOR_MOTION_PRESETS } from "@/lib/scene/cursor/cursorMotionPresets";
import {
	applyBuiltInLook,
	BUILT_IN_LOOKS,
	type BuiltInLook,
	findMatchingBuiltInLook,
	type LookState,
	type LookTarget,
	matchesBuiltInLook,
} from "./builtInLooks";

function lookById(id: BuiltInLook["id"]) {
	const look = BUILT_IN_LOOKS.find((item) => item.id === id);
	if (!look) throw new Error(`missing look ${id}`);
	return look;
}

/** Applies a look to a plain state object, the way the editor's setters would. */
function stateAfter(look: BuiltInLook, initial: LookState): LookState {
	const state = { ...initial, padding: { ...initial.padding } };
	const target: LookTarget = {
		frame: (patch) => Object.assign(state, patch),
		camera: (patch) => Object.assign(state, patch),
		// The cursor group's fields are the look state's `cursor…` fields.
		cursor: (patch) => {
			for (const [key, value] of Object.entries(patch)) {
				Object.assign(state, { [`cursor${key[0].toUpperCase()}${key.slice(1)}`]: value });
			}
		},
		setAspectRatio: (value) => {
			state.aspectRatio = value;
		},
	};
	applyBuiltInLook(look, target);
	return state;
}

const INITIAL: LookState = {
	wallpaper: "/wallpapers/tahoe-light.jpg",
	backgroundBlur: 2,
	padding: { top: 20, bottom: 20, left: 20, right: 20, linked: true },
	borderRadius: 8,
	shadowIntensity: 0.67,
	aspectRatio: "16:9",
	cursorStyle: "tahoe",
	cursorClickEffect: "none",
	zoomInDurationMs: 1234,
	zoomOutDurationMs: 1234,
	cursorSize: 3,
	cursorSmoothing: 0.4,
	cursorSpringStiffnessMultiplier: 1,
	cursorSpringDampingMultiplier: 1,
	cursorSpringMassMultiplier: 1,
	cursorClickBounce: 1,
	cursorClickBounceDuration: 200,
};

describe("built-in looks", () => {
	it("have unique ids and names", () => {
		expect(new Set(BUILT_IN_LOOKS.map((look) => look.id)).size).toBe(BUILT_IN_LOOKS.length);
		expect(new Set(BUILT_IN_LOOKS.map((look) => look.name)).size).toBe(BUILT_IN_LOOKS.length);
	});

	it("match the state they produce, and only that look", () => {
		expect(findMatchingBuiltInLook(INITIAL)).toBeNull();
		for (const look of BUILT_IN_LOOKS) {
			const state = stateAfter(look, INITIAL);
			expect(matchesBuiltInLook(state, look)).toBe(true);
			expect(findMatchingBuiltInLook(state)).toBe(look.id);
		}
	});

	it("set background, frame, cursor and the zoom motion preset in one go", () => {
		const dusk = lookById("dusk");
		const state = stateAfter(dusk, INITIAL);
		const motion = CURSOR_MOTION_PRESETS[dusk.motionPreset ?? "focused"];
		expect(dusk.motionPreset).toBe("smooth");
		expect(state).toMatchObject({
			wallpaper: dusk.wallpaper,
			backgroundBlur: dusk.backgroundBlur,
			padding: { top: dusk.padding, bottom: dusk.padding, linked: true },
			borderRadius: dusk.borderRadius,
			shadowIntensity: dusk.shadowIntensity,
			cursorStyle: dusk.cursorStyle,
			cursorClickEffect: dusk.cursorClickEffect,
			zoomInDurationMs: motion.zoomInDurationMs,
			cursorSpringStiffnessMultiplier: motion.cursorSpringStiffnessMultiplier,
		});
		// Looks other than "No background" keep the canvas shape.
		expect(state.aspectRatio).toBe(INITIAL.aspectRatio);
	});

	it("stop matching as soon as a setting they control changes", () => {
		const sand = stateAfter(lookById("sand"), INITIAL);
		expect(findMatchingBuiltInLook({ ...sand, shadowIntensity: 0.2 })).toBeNull();
		expect(findMatchingBuiltInLook({ ...sand, cursorClickEffect: "echo" })).toBeNull();
		expect(findMatchingBuiltInLook({ ...sand, zoomInDurationMs: 999 })).toBeNull();
		expect(
			findMatchingBuiltInLook({
				...sand,
				padding: { ...sand.padding, left: 3, linked: false },
			}),
		).toBeNull();
		// Settings outside the look do not matter.
		expect(findMatchingBuiltInLook({ ...sand, aspectRatio: "1:1" })).toBe("sand");
	});

	it("'No background' only removes the background: wallpaper, cursor and motion stay", () => {
		const frame = vi.fn();
		const look = lookById("noBackground");
		const state = stateAfter(look, INITIAL);
		applyBuiltInLook(look, { ...stubTarget(), frame });
		expect(frame.mock.calls[0][0]).not.toHaveProperty("wallpaper");
		expect(state.wallpaper).toBe(INITIAL.wallpaper);
		expect(state.aspectRatio).toBe("native");
		expect(state.padding).toMatchObject({ top: 0, bottom: 0, left: 0, right: 0 });
		expect(findMatchingBuiltInLook({ ...state, wallpaper: "#123456" })).toBe("noBackground");
		expect(findMatchingBuiltInLook({ ...state, aspectRatio: "16:9" })).toBeNull();
		// Click effects and zoom motion set in other tabs survive, and do not unselect the look.
		const withClicks = stateAfter(look, { ...INITIAL, cursorClickEffect: "ripple" });
		expect(withClicks).toMatchObject({
			cursorStyle: INITIAL.cursorStyle,
			cursorClickEffect: "ripple",
			zoomInDurationMs: INITIAL.zoomInDurationMs,
			cursorSpringMassMultiplier: INITIAL.cursorSpringMassMultiplier,
		});
		expect(findMatchingBuiltInLook(withClicks)).toBe("noBackground");
	});
});

function stubTarget(): LookTarget {
	const noop = () => undefined;
	return {
		frame: noop,
		camera: noop,
		cursor: noop,
		setAspectRatio: noop,
	};
}
