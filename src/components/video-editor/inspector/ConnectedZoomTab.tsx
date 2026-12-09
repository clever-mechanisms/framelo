import { useCallback, useMemo, useState } from "react";
import { toast } from "@/components/ui/toast";
import { useScopedT } from "@/contexts/I18nContext";
import type { AutoZoomPreset, ZoomRegion } from "@/lib/scene/model/zoom";
import { mapCursorTelemetryToTimeline } from "../autoZoom/clipTelemetryMapping";
import { useEditingController } from "../controllers/editorControllers";
import { type EditorialAiZoomRunSummary, useEditorialAiZoom } from "../hooks/useEditorialAiZoom";
import { useEditorProject, useEditorRefs, useEditorTimeline } from "../state/editorStore";
import { ZoomTab } from "./ZoomTab";

/** Connects ZoomTab to Smart Auto-Zoom presets (Lane 4) and Editorial AI Zoom (Lane 5). */
export function ConnectedZoomTab() {
	const tSettings = useScopedT("settings");
	const { edit, update } = useEditorTimeline();
	const { videoPath, videoSourcePath } = useEditorProject();
	const { timelineRef, videoPlaybackRef } = useEditorRefs();
	const { cursor, projection } = useEditingController();
	const [autoZoomPreset, setAutoZoomPreset] = useState<AutoZoomPreset>("balanced");

	const timelineCursorTelemetry = useMemo(
		() => mapCursorTelemetryToTimeline(cursor.normalizedCursorTelemetry, edit.clipRegions),
		[cursor.normalizedCursorTelemetry, edit.clipRegions],
	);

	const handleRegenerateAutoZooms = useCallback(
		(preset: AutoZoomPreset) => {
			if (timelineRef.current?.regenerateAutoZooms) {
				void timelineRef.current.regenerateAutoZooms({ preset });
				return;
			}
			void timelineRef.current?.suggestZooms({ replaceAuto: true, preset });
		},
		[timelineRef],
	);

	const handleApplyEditorialZooms = useCallback(
		(regions: ZoomRegion[], summary: EditorialAiZoomRunSummary) => {
			update("zoomRegions", () => regions);
			toast.success(
				tSettings("zoom.editorialAi.appliedSummary", "Applied zooms: {{count}}", {
					count: regions.length,
				}),
			);
			if (summary.visionReason) {
				const notify =
					summary.visionReason === "timeout" || summary.visionReason === "failed"
						? toast.warning
						: toast.info;
				notify(
					tSettings(
						"zoom.editorialAi.visionUnavailableFallback",
						"Visual analysis is unavailable. Zooms use narration and cursor activity.",
					),
				);
			}
		},
		[tSettings, update],
	);

	const editorial = useEditorialAiZoom({
		totalMs: Math.max(0, Math.round(projection.timelineDuration * 1000)),
		captionCues: projection.effectiveCaptionRegions,
		zoomRegions: edit.zoomRegions,
		cursorTelemetry: timelineCursorTelemetry,
		videoPlaybackRef,
		sourceKey: videoSourcePath ?? videoPath,
		mapTimeToSourceMs: projection.mapTimelineTimeToSourceTime,
		onApplyZoomRegions: handleApplyEditorialZooms,
	});

	const handleRunEditorialAiZoom = useCallback(() => {
		if (projection.effectiveCaptionRegions.length === 0 && edit.zoomRegions.length === 0) {
			toast.info(
				tSettings(
					"zoom.editorialAi.noCaptionsHint",
					"Generate or import captions to time zooms to your narration.",
				),
			);
			return;
		}
		void editorial.runEditorialAiZoom();
	}, [edit.zoomRegions.length, editorial, projection.effectiveCaptionRegions.length, tSettings]);

	return (
		<ZoomTab
			autoZoomPreset={autoZoomPreset}
			onAutoZoomPresetChange={setAutoZoomPreset}
			onRegenerateAutoZooms={handleRegenerateAutoZooms}
			onRunEditorialAiZoom={handleRunEditorialAiZoom}
			isRunningEditorialAiZoom={editorial.isAnalyzing}
			editorialAiZoomDisabled={projection.timelineDuration <= 0}
		/>
	);
}
