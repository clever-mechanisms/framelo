import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import {
	DEFAULT_ZOOM_DEPTH,
	ZOOM_DEPTH_SCALES,
	type ZoomDepth,
	type ZoomFocus,
	type ZoomRegion,
} from "@/lib/scene/model/zoom";

export interface NormalizedRect {
	x: number;
	y: number;
	width: number;
	height: number;
}
export interface AXSemanticTarget {
	role: string;
	subrole?: string;
	bounds?: NormalizedRect;
	containerRole?: string;
	containerBounds?: NormalizedRect;
	caretBounds?: NormalizedRect;
	isNoise?: boolean;
	pid?: number;
}
export interface DirtyRectEnvelope {
	timeMs: number;
	rects: NormalizedRect[];
	totalCoverage: number;
	isFullScreenTransition?: boolean;
}
export interface ScrollTelemetryEvent {
	timeMs: number;
	deltaX: number;
	deltaY: number;
	velocity?: number;
}
export interface AppSwitchTelemetryEvent {
	timeMs: number;
	appName: string;
	bundleId?: string;
	windowTitle?: string;
}
export type VisualOutcomeKind =
	| "none"
	| "localNearClick"
	| "localRemoteResult"
	| "fullScreenTransition";
export type SmartAutoZoomPreset = "subtle" | "balanced" | "dynamic";
export type SmartZoomSource = "manual" | "auto";
export type ExtendedCursorTelemetryPoint = CursorTelemetryPoint & {
	inBounds?: boolean;
	semanticTarget?: AXSemanticTarget;
};
export interface SmartZoomTelemetryExtras {
	scrollEvents?: ScrollTelemetryEvent[];
	appSwitches?: AppSwitchTelemetryEvent[];
	dirtyRects?: DirtyRectEnvelope[];
}
export interface SmartZoomRegionMetadata {
	scale?: number;
	source?: SmartZoomSource;
	visualOutcome?: VisualOutcomeKind;
	targetRect?: NormalizedRect;
}
export type SmartZoomRegion = ZoomRegion & SmartZoomRegionMetadata;
export interface VisualOutcomeAnalysis {
	kind: VisualOutcomeKind;
	bounds: NormalizedRect | null;
	focus: ZoomFocus | null;
	totalCoverage: number;
	isSustainedMotion: boolean;
	confidence: number;
	peakTimeMs: number | null;
	source: "dirtyRects" | "frameDiff" | "appSwitch" | "none";
}
export interface AutonomousVisualEvent {
	timeMs: number;
	stableEndMs: number;
	bounds: NormalizedRect;
	focus: ZoomFocus;
	coverage: number;
}
export interface VideoFrameRgba {
	width: number;
	height: number;
	data: Uint8ClampedArray | Uint8Array;
}
export interface VideoFrameSampler {
	sampleFrame: (timeMs: number) => Promise<VideoFrameRgba | null>;
}

export function scaleToNearestZoomDepth(scale: number): ZoomDepth {
	const depths = Object.keys(ZOOM_DEPTH_SCALES).map(Number) as ZoomDepth[];
	return depths.reduce(
		(best, depth) =>
			Math.abs(ZOOM_DEPTH_SCALES[depth] - scale) < Math.abs(ZOOM_DEPTH_SCALES[best] - scale)
				? depth
				: best,
		DEFAULT_ZOOM_DEPTH,
	);
}

export function attachSmartZoomMetadata(
	region: ZoomRegion,
	metadata?: SmartZoomRegionMetadata,
): SmartZoomRegion {
	return { ...region, ...metadata };
}

export function isAutoZoomRegion(region: ZoomRegion): boolean {
	return (region as SmartZoomRegion).source === "auto";
}
