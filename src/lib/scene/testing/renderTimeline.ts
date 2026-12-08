import type { RenderTimeline } from "@/lib/scene/editTimeline";
import { DEFAULT_AUTO_CAPTION_SETTINGS } from "@/lib/scene/model/captions";

/**
 * A render timeline for tests: one untouched clip over the recording (what the editor makes for
 * a new recording) and nothing else, with `overrides` on top.
 */
export function testRenderTimeline(overrides: Partial<RenderTimeline> = {}): RenderTimeline {
	return {
		clipRegions: [{ id: "clip-1", startMs: 0, endMs: 10_000, speed: 1 }],
		trimRegions: [],
		zoomRegions: [],
		annotationRegions: [],
		audioRegions: [],
		autoCaptions: [],
		autoCaptionSettings: DEFAULT_AUTO_CAPTION_SETTINGS,
		speedRegions: [],
		cursorTelemetry: [],
		keystrokeOverlay: null,
		...overrides,
	};
}
