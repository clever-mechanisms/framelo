import type { SmartAutoZoomPreset } from "@/lib/scene/camera/smartZoomTypes";

export interface AutoZoomSettings {
	minScale: number;
	maxScale: number;
	defaultScale: number;
	minImportance: number;
	maxLead: number;
	minHold: number;
	maxHold: number;
	spacingMs: number;
	clusterGapMs: number;
	clusterMaxDist: number;
	maxUnbrokenZoomMs: number;
}
export const AUTO_ZOOM_PRESETS: Record<SmartAutoZoomPreset, AutoZoomSettings> = {
	subtle: {
		minScale: 1.25,
		maxScale: 1.9,
		defaultScale: 1.5,
		minImportance: 3,
		maxLead: 450,
		minHold: 1300,
		maxHold: 1600,
		spacingMs: 700,
		clusterGapMs: 2200,
		clusterMaxDist: 0.32,
		maxUnbrokenZoomMs: 12000,
	},
	balanced: {
		minScale: 1.3,
		maxScale: 2.8,
		defaultScale: 1.8,
		minImportance: 2,
		maxLead: 450,
		minHold: 1200,
		maxHold: 1800,
		spacingMs: 0,
		clusterGapMs: 2200,
		clusterMaxDist: 0.32,
		maxUnbrokenZoomMs: 13500,
	},
	dynamic: {
		minScale: 1.4,
		maxScale: 3,
		defaultScale: 2.1,
		minImportance: 1,
		maxLead: 420,
		minHold: 1200,
		maxHold: 1700,
		spacingMs: 0,
		clusterGapMs: 2200,
		clusterMaxDist: 0.32,
		maxUnbrokenZoomMs: 15000,
	},
};
