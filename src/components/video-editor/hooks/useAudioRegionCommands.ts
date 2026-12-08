import type { Span } from "dnd-timeline";
import { type Dispatch, type SetStateAction, useCallback, useMemo } from "react";
import type { UpdateEditTimeline } from "@/components/video-editor/state/useTimelineState";
import type { EditorIds } from "@/lib/scene/editorIds";
import type { AudioRegion } from "@/lib/scene/model/audioTypes";
import type { EditorEffectSection } from "../../../lib/editorSections";
import { moveRegionToSpan } from "../timeline/core/spans";
import type { SelectTimelineItem } from "../timeline/core/timelineSelection";

interface UseAudioRegionCommandsParams {
	select: SelectTimelineItem;
	update: UpdateEditTimeline;
	selectedAudioId: string | null;
	setActiveEffectSection: Dispatch<SetStateAction<EditorEffectSection>>;
	ids: EditorIds;
}

export function useAudioRegionCommands({
	select,
	update,
	selectedAudioId,
	setActiveEffectSection,
	ids,
}: UseAudioRegionCommandsParams) {
	const handleSelectAudio = useCallback(
		(id: string | null) => {
			select("audio", id);
			if (id) setActiveEffectSection("audio");
		},
		[select, setActiveEffectSection],
	);

	const handleAudioAdded = useCallback(
		(span: Span, audioPath: string, trackIndex?: number) => {
			const id = ids.next("audio");
			const newRegion: AudioRegion = {
				id,
				startMs: Math.round(span.start),
				endMs: Math.round(span.end),
				audioPath,
				volume: 1,
				normalize: false,
				trackIndex,
			};
			update("audioRegions", (current) => [...current, newRegion]);
			select("audio", id);
			setActiveEffectSection("audio");
		},
		[ids, select, setActiveEffectSection, update],
	);

	const handleAudioSpanChange = useCallback(
		(id: string, span: Span, trackIndex?: number) => {
			update("audioRegions", (current) => moveRegionToSpan(current, id, span, trackIndex));
		},
		[update],
	);

	const handleAudioVolumeChange = useCallback(
		(volume: number) => {
			if (!selectedAudioId || !Number.isFinite(volume)) return;
			const nextVolume = Math.max(0, Math.min(1, volume));
			update("audioRegions", (current) =>
				current.map((region) =>
					region.id === selectedAudioId ? { ...region, volume: nextVolume } : region,
				),
			);
		},
		[selectedAudioId, update],
	);

	const handleAudioDelete = useCallback(
		(id: string) => {
			update("audioRegions", (current) => current.filter((region) => region.id !== id));
			if (selectedAudioId === id) select("audio", null);
		},
		[select, selectedAudioId, update],
	);

	const handleAudioNormalizeChange = useCallback(
		(normalize: boolean) => {
			if (!selectedAudioId) return;
			update("audioRegions", (current) =>
				current.map((region) =>
					region.id === selectedAudioId ? { ...region, normalize } : region,
				),
			);
		},
		[selectedAudioId, update],
	);

	return useMemo(
		() => ({
			handleSelectAudio,
			handleAudioAdded,
			handleAudioSpanChange,
			handleAudioVolumeChange,
			handleAudioDelete,
			handleAudioNormalizeChange,
		}),
		[
			handleSelectAudio,
			handleAudioAdded,
			handleAudioSpanChange,
			handleAudioVolumeChange,
			handleAudioDelete,
			handleAudioNormalizeChange,
		],
	);
}
