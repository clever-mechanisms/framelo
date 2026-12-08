import {
	CURSOR_MOTION_PRESETS,
	type CursorMotionPresetId,
	type CursorMotionPresetSelectionInput,
	getMatchingCursorMotionPresetId,
} from "@/lib/scene/cursor/cursorMotionPresets";
import type { CursorClickEffectStyle, CursorStyle } from "@/lib/scene/model/cursor";
import type { Padding } from "@/lib/scene/model/framing";
import type { CameraMotionSettings, CursorSettings, FrameStyle } from "@/lib/scene/sceneSettings";
import type { AspectRatio } from "@/utils/aspectRatioUtils";

const BUILT_IN_LOOK_IDS = ["clean", "dusk", "sand", "moss", "midnight", "noBackground"] as const;

export type BuiltInLookId = (typeof BUILT_IN_LOOK_IDS)[number];

/**
 * A one-click look: background, frame, cursor and zoom motion together.
 * Fields a look leaves out (`wallpaper: null`, no `aspectRatio`, no cursor or motion) stay as
 * the user set them.
 */
export interface BuiltInLook {
	id: BuiltInLookId;
	/** Fallback name; the UI shows `settings.looks.<id>`. */
	name: string;
	/** Background value (hex color here); null keeps the current background. */
	wallpaper: string | null;
	backgroundBlur: number;
	/** Padding on every side, in percent. */
	padding: number;
	borderRadius: number;
	shadowIntensity: number;
	aspectRatio?: AspectRatio;
	cursorStyle?: CursorStyle;
	cursorClickEffect?: CursorClickEffectStyle;
	motionPreset?: CursorMotionPresetId;
}

export const BUILT_IN_LOOKS: readonly BuiltInLook[] = [
	{
		id: "clean",
		name: "Clean",
		wallpaper: "#E9EDF3",
		backgroundBlur: 0,
		padding: 14,
		borderRadius: 6,
		shadowIntensity: 0.35,
		cursorStyle: "macos",
		cursorClickEffect: "ripple",
		motionPreset: "focused",
	},
	{
		id: "dusk",
		name: "Dusk",
		wallpaper: "#33405C",
		backgroundBlur: 0,
		padding: 14,
		borderRadius: 8,
		shadowIntensity: 0.8,
		cursorStyle: "macos",
		cursorClickEffect: "ripple",
		motionPreset: "smooth",
	},
	{
		id: "sand",
		name: "Sand",
		wallpaper: "#C9A27E",
		backgroundBlur: 0,
		padding: 16,
		borderRadius: 10,
		shadowIntensity: 0.55,
		cursorStyle: "macos",
		cursorClickEffect: "spotlight",
		motionPreset: "smooth",
	},
	{
		id: "moss",
		name: "Moss",
		wallpaper: "#4F6B53",
		backgroundBlur: 0,
		padding: 12,
		borderRadius: 6,
		shadowIntensity: 0.6,
		cursorStyle: "macos",
		cursorClickEffect: "echo",
		motionPreset: "focused",
	},
	{
		id: "midnight",
		name: "Midnight",
		wallpaper: "#0F1115",
		backgroundBlur: 0,
		padding: 10,
		borderRadius: 6,
		shadowIntensity: 1,
		cursorStyle: "macos",
		cursorClickEffect: "ripple",
		motionPreset: "focused",
	},
	{
		id: "noBackground",
		name: "No background",
		wallpaper: null,
		backgroundBlur: 0,
		padding: 0,
		borderRadius: 0,
		shadowIntensity: 0,
		aspectRatio: "native",
		// Only removes the background (the same as the Transparent background switch, plus
		// square corners and no shadow); the cursor and zoom motion stay as the user set them.
	},
];

/** The editor values a look reads to tell whether it is the current look. */
export interface LookState extends CursorMotionPresetSelectionInput {
	wallpaper: string;
	backgroundBlur: number;
	padding: Padding;
	borderRadius: number;
	shadowIntensity: number;
	aspectRatio: AspectRatio;
	cursorStyle: CursorStyle;
	cursorClickEffect: CursorClickEffectStyle;
}

/** Where a look writes: patches of the scene groups it sets (as `useAppearanceState.groupChanges`), plus the aspect ratio. */
export interface LookTarget {
	frame: (patch: Partial<FrameStyle>) => void;
	camera: (patch: Partial<CameraMotionSettings>) => void;
	cursor: (patch: Partial<CursorSettings>) => void;
	setAspectRatio: (value: AspectRatio) => void;
}

const nearlyEqual = (a: number, b: number) => Math.abs(a - b) < 0.0005;

function sameWallpaper(a: string, b: string) {
	return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Whether every setting the look controls still has the look's value. */
export function matchesBuiltInLook(state: LookState, look: BuiltInLook): boolean {
	if (look.wallpaper !== null && !sameWallpaper(state.wallpaper, look.wallpaper)) return false;
	if (look.aspectRatio !== undefined && state.aspectRatio !== look.aspectRatio) return false;
	const { top, bottom, left, right } = state.padding;
	if (look.cursorStyle !== undefined && state.cursorStyle !== look.cursorStyle) return false;
	if (
		look.cursorClickEffect !== undefined &&
		state.cursorClickEffect !== look.cursorClickEffect
	) {
		return false;
	}
	if (
		look.motionPreset !== undefined &&
		getMatchingCursorMotionPresetId(state) !== look.motionPreset
	) {
		return false;
	}
	return (
		[top, bottom, left, right].every((side) => nearlyEqual(side, look.padding)) &&
		nearlyEqual(state.backgroundBlur, look.backgroundBlur) &&
		nearlyEqual(state.borderRadius, look.borderRadius) &&
		nearlyEqual(state.shadowIntensity, look.shadowIntensity)
	);
}

export function findMatchingBuiltInLook(state: LookState): BuiltInLookId | null {
	return BUILT_IN_LOOKS.find((look) => matchesBuiltInLook(state, look))?.id ?? null;
}

/** Applies every value of the look; values the look leaves out are untouched. */
export function applyBuiltInLook(look: BuiltInLook, target: LookTarget) {
	target.frame({
		...(look.wallpaper === null ? {} : { wallpaper: look.wallpaper }),
		backgroundBlur: look.backgroundBlur,
		padding: {
			top: look.padding,
			bottom: look.padding,
			left: look.padding,
			right: look.padding,
			linked: true,
		},
		borderRadius: look.borderRadius,
		shadowIntensity: look.shadowIntensity,
	});
	if (look.aspectRatio !== undefined) target.setAspectRatio(look.aspectRatio);
	const cursor: Partial<CursorSettings> = {};
	if (look.cursorStyle !== undefined) cursor.style = look.cursorStyle;
	if (look.cursorClickEffect !== undefined) cursor.clickEffect = look.cursorClickEffect;
	if (look.motionPreset !== undefined) {
		const motion = CURSOR_MOTION_PRESETS[look.motionPreset];
		target.camera({
			zoomInDurationMs: motion.zoomInDurationMs,
			zoomOutDurationMs: motion.zoomOutDurationMs,
		});
		Object.assign(cursor, {
			size: motion.cursorSize,
			smoothing: motion.cursorSmoothing,
			springStiffnessMultiplier: motion.cursorSpringStiffnessMultiplier,
			springDampingMultiplier: motion.cursorSpringDampingMultiplier,
			springMassMultiplier: motion.cursorSpringMassMultiplier,
			clickBounce: motion.cursorClickBounce,
			clickBounceDuration: motion.cursorClickBounceDuration,
		});
	}
	if (Object.keys(cursor).length > 0) target.cursor(cursor);
}
