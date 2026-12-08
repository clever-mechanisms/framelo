import { MAX_ZOOM_SCALE } from "../model/zoom";
import type { SpringMassDamperConfig } from "./springMassDamper";

export function opticalAmount(viewportWidth: number) {
	return 1 / Math.max(1 / MAX_ZOOM_SCALE, Math.min(1, viewportWidth));
}

export function panSpring(speed: number): SpringMassDamperConfig {
	const omega = 9.2 * (1 + 0.4 * Math.min(1, speed / 1.5));
	return { mass: 1, tension: omega * omega, friction: 2 * omega };
}

/** Cap's `ScreenMovementSpring` default. */
export const CAP_SCREEN_MOVEMENT_SPRING = { stiffness: 200, damping: 40, mass: 2.25 } as const;
/**
 * Framelo's default camera spring multipliers (stiffness, damping, mass). They map onto the
 * Cap spring relative to these values, so a project on the defaults gets Cap's spring exactly.
 */
export const DEFAULT_CAMERA_SPRING_MULTIPLIERS = {
	stiffness: 1,
	damping: 1.13,
	mass: 1.12,
} as const;
/**
 * The zoom in/out durations (Focused 200 ms, Smooth ~1.5 s / ~1 s) stretch the spring in
 * time: the Focused duration keeps Cap's spring, every extra 600 ms (about one settle of
 * that spring) adds one more settle time.
 */
const SPRING_REFERENCE_DURATION_MS = 200;
const SPRING_SETTLE_MS = 600;
const MIN_SPRING_TIME_SCALE = 0.25;

interface SpringMultipliers {
	cameraSpringStiffnessMultiplier?: number;
	cameraSpringDampingMultiplier?: number;
	cameraSpringMassMultiplier?: number;
}
function multiplierRatio(value: number | undefined, defaultValue: number) {
	const clamped =
		typeof value === "number" && Number.isFinite(value)
			? Math.min(3, Math.max(0.25, value))
			: defaultValue;
	return clamped / defaultValue;
}

/** Time stretch for a zoom in/out duration: 1 at the Focused preset's 200 ms. */
export function getZoomSpringTimeScale(durationMs: number | undefined) {
	if (typeof durationMs !== "number" || !Number.isFinite(durationMs)) return 1;
	return Math.max(
		MIN_SPRING_TIME_SCALE,
		1 + (durationMs - SPRING_REFERENCE_DURATION_MS) / SPRING_SETTLE_MS,
	);
}

/**
 * Cap's screen spring scaled by the camera multipliers (relative to Framelo's defaults)
 * and stretched in time by `timeScale` (k / s², c / s keeps the damping ratio).
 */
export function resolveZoomTimelineSpring(
	settings: SpringMultipliers,
	timeScale = 1,
): SpringMassDamperConfig {
	return scaledSpring(settings, CAP_SCREEN_MOVEMENT_SPRING, timeScale);
}

function scaledSpring(
	settings: SpringMultipliers,
	reference: { stiffness: number; damping: number; mass: number },
	timeScale: number,
): SpringMassDamperConfig {
	const scale = Math.max(MIN_SPRING_TIME_SCALE, timeScale);
	return {
		tension:
			(reference.stiffness *
				multiplierRatio(
					settings.cameraSpringStiffnessMultiplier,
					DEFAULT_CAMERA_SPRING_MULTIPLIERS.stiffness,
				)) /
			(scale * scale),
		friction:
			(reference.damping *
				multiplierRatio(
					settings.cameraSpringDampingMultiplier,
					DEFAULT_CAMERA_SPRING_MULTIPLIERS.damping,
				)) /
			scale,
		mass:
			reference.mass *
			multiplierRatio(
				settings.cameraSpringMassMultiplier,
				DEFAULT_CAMERA_SPRING_MULTIPLIERS.mass,
			),
	};
}

const BASE_SCALE_OMEGA = 10.8;
const opticalMass = CAP_SCREEN_MOVEMENT_SPRING.mass;
const opticalReference = {
	stiffness: BASE_SCALE_OMEGA ** 2 * opticalMass,
	damping: 2 * BASE_SCALE_OMEGA * opticalMass,
	mass: opticalMass,
};

export function opticalSpring(settings: SpringMultipliers, durationMs?: number) {
	return scaledSpring(settings, opticalReference, getZoomSpringTimeScale(durationMs));
}
