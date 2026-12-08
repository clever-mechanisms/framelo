import type { CameraFrame } from "@/lib/scene/camera/cameraDriver";
import {
	type CursorFollowCameraState,
	createCursorFollowCameraState,
} from "@/lib/scene/camera/cursorFollowCamera";
import { getFrameMotionSample } from "@/lib/scene/camera/frameMotionSample";
import {
	type PreviewMotionMode,
	resolvePreviewMotionMode,
	shouldComposePreviewFrame,
} from "@/lib/scene/camera/sceneMotion";
import type { SceneCompositor } from "@/lib/scene/compositor/SceneCompositor";
import type { PixiCursorOverlay } from "@/lib/scene/cursor/cursorRenderer";
import type { CursorViewportRect } from "@/lib/scene/model/cursorViewport";
import { DEFAULT_SCENE_SETTINGS } from "@/lib/scene/sceneSettings";
import type { PreviewCameraDriver } from "./previewCameraDriver";
import type { PreviewSceneInputs } from "./previewSceneInputs";

// The preview ticker: composes one frame of the Pixi scene (camera, masks, colour grade,
// cursor) and tells the DOM layers around the canvas where the camera went.

type FrameMotionSample = ReturnType<typeof getFrameMotionSample>;

/** What a composed frame updates outside the Pixi scene. */
export interface PreviewFrameHooks {
	/** The applied camera changed: the DOM overlays that follow it (annotations) move. */
	onSceneTransform: (scale: number, x: number, y: number) => void;
	renderKeystrokes: (timelineTimeMs: number, sourceTimeMs: number) => void;
}

/**
 * The playback state a frame is composed from (PreviewSceneEngine); the settings and the
 * timeline come from the commit's inputs (`setInputs`).
 */
export interface PreviewFrameScene {
	/** Timeline time in seconds. */
	readonly timelineTime: number;
	/** Source media time in milliseconds. */
	readonly sourceTimeMs: number;
	readonly isPlaying: boolean;
	readonly isSeeking: boolean;
	/** The next frame composes exactly (after a seek, a layout or a paused edit). */
	snapPausedFrame: boolean;
	readonly video: HTMLVideoElement | null;
	readonly baseMask: CursorViewportRect;
	readonly cursorOverlay: PixiCursorOverlay | null;
	/** The project's camera (timeline or spring; see cameraDriver). */
	readonly cameraDriver: PreviewCameraDriver;
	readonly hooks: PreviewFrameHooks;
	/** Pixelate/blur mask passes and the spotlight layer, from the camera just applied. */
	syncAnnotationMasks(): void;
	/** Advances the colour grade pass (when one is attached) to timeline time `timeMs`. */
	updateColorGrade(timeMs: number): void;
}

/** Classic mode and seeks snap; a frame that steps back in media time holds the pose. */
function getSpringCameraStep(
	motionMode: PreviewMotionMode,
	contentAdvanced: boolean,
): "snap" | "spring" | "hold" {
	if (motionMode === "snap") return "snap";
	if (motionMode === "spring" && contentAdvanced) return "spring";
	return "hold";
}

/**
 * Composes preview frames like the export compositor: exactly once for each content
 * timestamp. Repeated Pixi ticks at one media timestamp must not advance cursor springs
 * or clear the blur calculated for that frame.
 */
export class PreviewFrameComposer {
	private compositor: SceneCompositor | null = null;
	/** The last commit's props (null before the first one). */
	private inputs: PreviewSceneInputs | null = null;
	private lastRenderedContentTimeMs: number | null = null;
	private cursorFollowCamera: CursorFollowCameraState = createCursorFollowCameraState();
	private cursorFollowCameraNeedsReset = false;
	/** The camera's view of the frame being composed, rewritten every frame. */
	private readonly cameraFrame: CameraFrame = {
		timeMs: 0,
		cursorTimeMs: 0,
		deltaMs: 0,
		motion: "hold",
		isPlaying: false,
		camera: DEFAULT_SCENE_SETTINGS.camera,
		zoomRegions: [],
		cursorTelemetry: undefined,
		cursorFollow: this.cursorFollowCamera,
		frozenFrame: undefined,
	};
	// The camera last reported to the DOM overlays (they ignore sub-pixel moves).
	private reportedScale = 1;
	private reportedX = 0;
	private reportedY = 0;

	constructor(private readonly scene: PreviewFrameScene) {}

	/** Composes onto `compositor` from the next tick (null stops composing). */
	setCompositor(compositor: SceneCompositor | null) {
		this.compositor = compositor;
	}

	/** Composes from this commit's settings and timeline from the next tick. */
	setInputs(inputs: PreviewSceneInputs) {
		this.inputs = inputs;
	}

	/** A new source: the next composed frame is the first one. */
	forgetContentTime() {
		this.lastRenderedContentTimeMs = null;
	}

	/** The Pixi ticker callback. */
	readonly tick = () => {
		const scene = this.scene;
		const inputs = this.inputs;
		const compositor = this.compositor;
		if (!inputs || inputs.suspended || !compositor) {
			return;
		}

		const contentTimeMs = scene.timelineTime * 1000;
		const previousContentTimeMs = this.lastRenderedContentTimeMs;
		const deltaMs =
			previousContentTimeMs === null ? 1000 / 60 : contentTimeMs - previousContentTimeMs;
		const contentTimeChanged = previousContentTimeMs === null || Math.abs(deltaMs) > 0.0001;
		const motionMode = resolvePreviewMotionMode({
			isPlaying: scene.isPlaying,
			isSeeking: scene.isSeeking,
			shouldSnapPausedFrame: scene.snapPausedFrame,
			zoomClassicMode: inputs.settings.camera.classicMode,
		});
		if (
			!shouldComposePreviewFrame({
				motionMode,
				isSeeking: scene.isSeeking || Boolean(scene.video?.seeking),
				contentTimeChanged,
				shouldSnapPausedFrame: scene.snapPausedFrame,
			})
		) {
			return;
		}
		this.lastRenderedContentTimeMs = contentTimeMs;

		const sampleFrozenFrame = motionMode === "snap" && !scene.isPlaying;
		if (sampleFrozenFrame) {
			this.markCursorFollowCameraForReset();
		} else if (motionMode === "spring") {
			this.resetCursorFollowCameraIfMarked();
		}
		const frameSample = sampleFrozenFrame
			? getFrameMotionSample(contentTimeMs, inputs.timeline.clipRegions)
			: null;
		// A frame that steps back in media time holds the spring pose.
		const contentAdvanced = previousContentTimeMs === null || deltaMs > 0;
		const frame = this.writeCameraFrame(
			inputs,
			contentTimeMs,
			deltaMs,
			getSpringCameraStep(motionMode, contentAdvanced),
			sampleFrozenFrame ? frameSample : undefined,
		);
		// Advance scene motion from the source frame's media timestamp, exactly as
		// export does. Wall-clock ticker time makes speed regions and dropped UI
		// frames produce a different camera path from the encoded output.
		const driver = scene.cameraDriver.current;
		driver.advance(compositor, frame);
		this.commitCameraTransform(compositor, driver.apply(compositor, frame));
		this.finishFrame(compositor, inputs, sampleFrozenFrame, frameSample);
	};

	/**
	 * Frozen frames use independent camera samples: the next spring frame resumes from that new
	 * position instead of keeping full-zoom focus from before a seek.
	 */
	private markCursorFollowCameraForReset() {
		this.cursorFollowCameraNeedsReset = true;
	}

	private resetCursorFollowCameraIfMarked() {
		if (!this.cursorFollowCameraNeedsReset) return;
		this.cursorFollowCamera = createCursorFollowCameraState();
		this.cursorFollowCameraNeedsReset = false;
	}

	/** The camera's view of this frame, with the scene's current camera inputs. */
	private writeCameraFrame(
		inputs: PreviewSceneInputs,
		contentTimeMs: number,
		deltaMs: number,
		motion: CameraFrame["motion"],
		frozenFrame: CameraFrame["frozenFrame"],
	): CameraFrame {
		const scene = this.scene;
		const frame = this.cameraFrame;
		frame.timeMs = contentTimeMs;
		frame.cursorTimeMs = scene.sourceTimeMs;
		frame.deltaMs = deltaMs;
		frame.motion = motion;
		frame.isPlaying = scene.isPlaying;
		frame.camera = inputs.settings.camera;
		frame.zoomRegions = inputs.timeline.zoomRegions;
		frame.cursorTelemetry = inputs.timeline.cursorTelemetry;
		frame.cursorFollow = this.cursorFollowCamera;
		frame.frozenFrame = frozenFrame;
		return frame;
	}

	/** Records the applied camera for the DOM overlays (annotations follow it). */
	private commitCameraTransform(
		compositor: SceneCompositor,
		applied: { scale: number; x: number; y: number },
	) {
		const state = compositor.camera;
		state.x = applied.x;
		state.y = applied.y;
		state.appliedScale = applied.scale;
		if (
			Math.abs(this.reportedScale - applied.scale) < 0.001 &&
			Math.abs(this.reportedX - applied.x) < 0.1 &&
			Math.abs(this.reportedY - applied.y) < 0.1
		) {
			return;
		}
		this.reportedScale = applied.scale;
		this.reportedX = applied.x;
		this.reportedY = applied.y;
		this.scene.hooks.onSceneTransform(applied.scale, applied.x, applied.y);
	}

	private finishFrame(
		compositor: SceneCompositor,
		inputs: PreviewSceneInputs,
		sampleFrozenFrame: boolean,
		frameSample: FrameMotionSample | null,
	) {
		const scene = this.scene;
		scene.syncAnnotationMasks();
		scene.updateColorGrade(scene.timelineTime * 1000);

		inputs.layoutWebcamBubble(compositor.camera.appliedScale || 1);

		const timeMs = scene.sourceTimeMs;
		scene.cursorOverlay?.update(
			inputs.timeline.cursorTelemetry,
			timeMs,
			scene.baseMask,
			inputs.settings.cursor.show,
			scene.isSeeking || scene.snapPausedFrame,
			sampleFrozenFrame ? (frameSample?.previousSourceTimeMs ?? null) : undefined,
		);

		scene.hooks.renderKeystrokes(scene.timelineTime * 1000, timeMs);

		// Seeking events request one exact composition. Further Pixi ticks at the
		// same media timestamp must hold it just like an exported frame.
		if (scene.snapPausedFrame) {
			scene.snapPausedFrame = false;
		}
	}
}
