import { describe, expect, it } from "vitest";
import {
	createSpringState,
	getZoomSpringConfig,
	resetSpringState,
	type SpringState,
	stepSpringValue,
} from "@/lib/scene/camera/motionSmoothing";
import { computeZoomTransform } from "@/lib/scene/camera/zoomTransform";
import { type CameraMotionSettings, DEFAULT_SCENE_SETTINGS } from "@/lib/scene/sceneSettings";
import {
	createSceneCameraState,
	projectSceneCameraTarget,
	type SceneCameraPose,
	SceneCameraSprings,
	type SceneCameraState,
} from "./sceneCamera";

/*
 * Frozen copies of the two camera steps this module replaced: the export renderer's
 * `updateAnimationState` and the preview ticker's spring block (main f76cc16a). The shared
 * step must reproduce both bit for bit.
 */
interface LegacySprings {
	scale: SpringState;
	x: SpringState;
	y: SpringState;
}

function createLegacySprings(): LegacySprings {
	return { scale: createSpringState(1), x: createSpringState(0), y: createSpringState(0) };
}

function legacyExportStep(
	springs: LegacySprings,
	state: SceneCameraState,
	projectedTransform: SceneCameraPose,
	deltaMs: number,
	camera: CameraMotionSettings,
): void {
	const zoomSpringConfig = getZoomSpringConfig(camera.smoothness, {
		stiffnessMultiplier: camera.springStiffnessMultiplier,
		dampingMultiplier: camera.springDampingMultiplier,
		massMultiplier: camera.springMassMultiplier,
	});

	if (camera.classicMode) {
		state.appliedScale = projectedTransform.scale;
		state.x = projectedTransform.x;
		state.y = projectedTransform.y;
		resetSpringState(springs.scale, state.appliedScale);
		resetSpringState(springs.x, state.x);
		resetSpringState(springs.y, state.y);
	} else {
		state.appliedScale = stepSpringValue(
			springs.scale,
			projectedTransform.scale,
			deltaMs,
			zoomSpringConfig,
		);
		state.x = stepSpringValue(springs.x, projectedTransform.x, deltaMs, zoomSpringConfig);
		state.y = stepSpringValue(springs.y, projectedTransform.y, deltaMs, zoomSpringConfig);
	}
}

function legacyPreviewStep(
	springs: LegacySprings,
	state: SceneCameraState,
	projectedTransform: SceneCameraPose,
	motionMode: "spring" | "snap",
	previousContentTimeMs: number | null,
	deltaMs: number,
	camera: CameraMotionSettings,
): void {
	const contentAdvanced = previousContentTimeMs === null || deltaMs > 0;
	const zoomSpringConfig = getZoomSpringConfig(camera.smoothness, {
		stiffnessMultiplier: camera.springStiffnessMultiplier,
		dampingMultiplier: camera.springDampingMultiplier,
		massMultiplier: camera.springMassMultiplier,
	});
	let appliedScale: number;
	let appliedX: number;
	let appliedY: number;

	if (motionMode === "spring" && contentAdvanced) {
		appliedScale = stepSpringValue(
			springs.scale,
			projectedTransform.scale,
			deltaMs,
			zoomSpringConfig,
		);
		appliedX = stepSpringValue(springs.x, projectedTransform.x, deltaMs, zoomSpringConfig);
		appliedY = stepSpringValue(springs.y, projectedTransform.y, deltaMs, zoomSpringConfig);
	} else if (motionMode === "snap") {
		appliedScale = projectedTransform.scale;
		appliedX = projectedTransform.x;
		appliedY = projectedTransform.y;
		resetSpringState(springs.scale, appliedScale);
		resetSpringState(springs.x, appliedX);
		resetSpringState(springs.y, appliedY);
	} else {
		appliedScale = state.appliedScale;
		appliedX = state.x;
		appliedY = state.y;
	}

	// commitCameraTransform
	state.appliedScale = appliedScale;
	state.x = appliedX;
	state.y = appliedY;
}

/** Deterministic pseudo-random numbers (LCG). */
function createRandom(seed: number): () => number {
	let value = seed >>> 0;
	return () => {
		value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
		return value / 2 ** 32;
	};
}

const CAMERAS: CameraMotionSettings[] = [
	DEFAULT_SCENE_SETTINGS.camera,
	{ ...DEFAULT_SCENE_SETTINGS.camera, smoothness: 0 },
	{ ...DEFAULT_SCENE_SETTINGS.camera, smoothness: 1 },
	{
		...DEFAULT_SCENE_SETTINGS.camera,
		smoothness: 0.8,
		springStiffnessMultiplier: 2.5,
		springDampingMultiplier: 0.4,
		springMassMultiplier: 1.7,
	},
	{ ...DEFAULT_SCENE_SETTINGS.camera, classicMode: true },
];

/** Media times as a driver sees them: mostly forward, with stalls, jumps back and big gaps. */
function createFrameTimes(random: () => number, count: number): number[] {
	const times: number[] = [];
	let time = 0;
	for (let index = 0; index < count; index += 1) {
		const roll = random();
		if (roll < 0.05) time -= random() * 400;
		else if (roll < 0.1) time += 0;
		else if (roll < 0.13) time += 200 + random() * 2_000;
		else time += 1000 / 60 + (random() - 0.5) * 4;
		times.push(time);
	}
	return times;
}

function createTarget(random: () => number, previous: SceneCameraPose): SceneCameraPose {
	// Targets hold for a while and then jump, like zoom regions starting and ending.
	if (random() < 0.85) return previous;
	const scale = 1 + random() * 3;
	return { scale, x: (random() - 0.5) * 3_000, y: (random() - 0.5) * 2_000 };
}

function expectSameState(actual: SceneCameraState, expected: SceneCameraState): void {
	expect(Object.is(actual.appliedScale, expected.appliedScale)).toBe(true);
	expect(Object.is(actual.x, expected.x)).toBe(true);
	expect(Object.is(actual.y, expected.y)).toBe(true);
}

describe("SceneCameraSprings", () => {
	it("steps exactly like the export renderer did", () => {
		for (const [cameraIndex, camera] of CAMERAS.entries()) {
			const random = createRandom(1_000 + cameraIndex);
			const legacySprings = createLegacySprings();
			const legacyState = createSceneCameraState();
			const springs = new SceneCameraSprings();
			const state = createSceneCameraState();
			let lastContentTimeMs: number | null = null;
			let target: SceneCameraPose = { scale: 1, x: 0, y: 0 };

			for (const timeMs of createFrameTimes(random, 2_000)) {
				target = createTarget(random, target);
				const deltaMs = lastContentTimeMs !== null ? timeMs - lastContentTimeMs : 1000 / 60;
				lastContentTimeMs = timeMs;

				legacyExportStep(legacySprings, legacyState, target, deltaMs, camera);
				springs.step(
					state,
					target,
					camera.classicMode ? "snap" : "spring",
					deltaMs,
					camera,
				);
				expectSameState(state, legacyState);
			}
		}
	});

	it("steps exactly like the preview ticker did", () => {
		for (const [cameraIndex, camera] of CAMERAS.entries()) {
			const random = createRandom(2_000 + cameraIndex);
			const legacySprings = createLegacySprings();
			const legacyState = createSceneCameraState();
			const springs = new SceneCameraSprings();
			const state = createSceneCameraState();
			let previousContentTimeMs: number | null = null;
			let target: SceneCameraPose = { scale: 1, x: 0, y: 0 };

			for (const timeMs of createFrameTimes(random, 2_000)) {
				target = createTarget(random, target);
				const deltaMs =
					previousContentTimeMs !== null ? timeMs - previousContentTimeMs : 1000 / 60;
				// Seeks and classic playback snap; plain playback springs.
				const motionMode: "spring" | "snap" =
					camera.classicMode || random() < 0.05 ? "snap" : "spring";
				const contentAdvanced = previousContentTimeMs === null || deltaMs > 0;

				legacyPreviewStep(
					legacySprings,
					legacyState,
					target,
					motionMode,
					previousContentTimeMs,
					deltaMs,
					camera,
				);
				springs.step(
					state,
					target,
					motionMode === "snap" ? "snap" : contentAdvanced ? "spring" : "hold",
					deltaMs,
					camera,
				);
				previousContentTimeMs = timeMs;
				expectSameState(state, legacyState);
			}
		}
	});

	it("follows a settings change between frames", () => {
		const springs = new SceneCameraSprings();
		const legacySprings = createLegacySprings();
		const state = createSceneCameraState();
		const legacyState = createSceneCameraState();
		const target = { scale: 2, x: -400, y: -200 };
		for (let frame = 0; frame < 120; frame += 1) {
			const camera = CAMERAS[Math.floor(frame / 30) % 4];
			legacyExportStep(legacySprings, legacyState, target, 1000 / 60, camera);
			springs.step(state, target, "spring", 1000 / 60, camera);
			expectSameState(state, legacyState);
		}
	});
});

describe("projectSceneCameraTarget", () => {
	it("records the target and returns its exact pose", () => {
		const state = createSceneCameraState();
		const stageSize = { width: 1920, height: 1080 };
		const baseMask = { x: 120, y: 60, width: 1680, height: 960 };
		const target = { scale: 2.5, focus: { cx: 0.3, cy: 0.7 }, progress: 0.6 };

		const pose = projectSceneCameraTarget(state, target, stageSize, baseMask);

		expect(state).toMatchObject({ scale: 2.5, focusX: 0.3, focusY: 0.7, progress: 0.6 });
		expect(pose).toEqual(
			computeZoomTransform({
				stageSize,
				baseMask,
				zoomScale: 2.5,
				zoomProgress: 0.6,
				focusX: 0.3,
				focusY: 0.7,
			}),
		);
	});
});
