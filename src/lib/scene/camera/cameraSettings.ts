import type { ZoomEngine } from "./zoomTimeline";

/** The zoom camera: which engine drives it, its transitions and its spring. */
export interface CameraMotionSettings {
	/** Projects saved without it predate the timeline camera (legacy). */
	engine: ZoomEngine;
	/** Classic mode keeps every zoom on its own spot (no cursor follow). */
	classicMode: boolean;
	smoothness: number;
	connectZooms: boolean;
	zoomInDurationMs: number;
	zoomOutDurationMs: number;
	springStiffnessMultiplier: number;
	springDampingMultiplier: number;
	springMassMultiplier: number;
}
