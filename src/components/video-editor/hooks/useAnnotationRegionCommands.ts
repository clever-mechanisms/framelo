import type { Span } from "dnd-timeline";
import { useCallback, useMemo } from "react";
import type { UpdateEditTimeline } from "@/components/video-editor/state/useTimelineState";
import type { Translator } from "@/contexts/I18nContext";
import type { EditorIds } from "@/lib/scene/editorIds";
import { applyAnnotationRectEdit } from "@/lib/scene/frame/annotationMaskEditing";
import {
	type AnnotationRegion,
	DEFAULT_ANNOTATION_POSITION,
	DEFAULT_ANNOTATION_SIZE,
	DEFAULT_ANNOTATION_STYLE,
	DEFAULT_FIGURE_DATA,
	type FigureData,
} from "@/lib/scene/model/annotations";
import type { AnnotationTextFx } from "@/lib/scene/textFx/textFx";
import { applyTextPresetToRegion, patchRegionTextFx } from "@/lib/scene/textFx/textFxCommands";
import { moveRegionToSpan } from "../timeline/core/spans";
import type { SelectTimelineItem } from "../timeline/core/timelineSelection";
import { editorPlayheadStore } from "../videoPlayback/playheadStore";

interface UseAnnotationRegionCommandsParams {
	select: SelectTimelineItem;
	update: UpdateEditTimeline;
	selectedAnnotationId: string | null;
	ids: EditorIds;
	t: Translator;
}

export function useAnnotationRegionCommands({
	select,
	update,
	selectedAnnotationId,
	ids,
	t,
}: UseAnnotationRegionCommandsParams) {
	// New text annotations start with real, visible content (shown on the preview, the timeline block and in
	// the export), so it has to be in the user's language.
	const defaultText = t("editor.annotations.defaultText", "Enter text...");

	const handleAnnotationAdded = useCallback(
		(span: Span, trackIndex = 0) => {
			const id = ids.next("annotation");
			const newRegion: AnnotationRegion = {
				id,
				startMs: Math.round(span.start),
				endMs: Math.round(span.end),
				type: "text",
				content: defaultText,
				position: { ...DEFAULT_ANNOTATION_POSITION },
				size: { ...DEFAULT_ANNOTATION_SIZE },
				style: { ...DEFAULT_ANNOTATION_STYLE },
				zIndex: ids.nextAnnotationZIndex(),
				trackIndex,
			};
			update("annotationRegions", (current) => [...current, newRegion]);
			select("annotation", id);
		},
		[defaultText, ids, select, update],
	);

	const handleAnnotationSpanChange = useCallback(
		(id: string, span: Span, trackIndex?: number) => {
			update("annotationRegions", (current) =>
				moveRegionToSpan(current, id, span, trackIndex),
			);
		},
		[update],
	);

	const handleAnnotationDelete = useCallback(
		(id: string) => {
			update("annotationRegions", (current) => current.filter((region) => region.id !== id));
			if (selectedAnnotationId === id) select("annotation", null);
		},
		[select, selectedAnnotationId, update],
	);

	const handleAnnotationContentChange = useCallback(
		(id: string, content: string) => {
			update("annotationRegions", (current) =>
				current.map((region) => {
					if (region.id !== id) return region;
					if (region.type === "text") return { ...region, content, textContent: content };
					if (region.type === "image")
						return { ...region, content, imageContent: content };
					return { ...region, content };
				}),
			);
		},
		[update],
	);

	const handleAnnotationTypeChange = useCallback(
		(id: string, type: AnnotationRegion["type"]) => {
			update("annotationRegions", (current) =>
				current.map((region) => {
					if (region.id !== id) return region;
					const updated = { ...region, type };
					if (type === "text") updated.content = region.textContent || defaultText;
					else if (type === "image") updated.content = region.imageContent || "";
					else if (type === "figure") {
						updated.content = "";
						if (!region.figureData) updated.figureData = { ...DEFAULT_FIGURE_DATA };
					} else if (type === "blur") {
						updated.content = "";
						if (region.blurIntensity === undefined) updated.blurIntensity = 20;
					}
					return updated;
				}),
			);
		},
		[defaultText, update],
	);

	const updateRegion = useCallback(
		(id: string, patch: Partial<AnnotationRegion>) => {
			update("annotationRegions", (current) =>
				current.map((region) => (region.id === id ? { ...region, ...patch } : region)),
			);
		},
		[update],
	);

	const handleAnnotationStyleChange = useCallback(
		(id: string, style: Partial<AnnotationRegion["style"]>) => {
			update("annotationRegions", (current) =>
				current.map((region) =>
					region.id === id ? { ...region, style: { ...region.style, ...style } } : region,
				),
			);
		},
		[update],
	);
	const handleAnnotationFigureDataChange = useCallback(
		(id: string, figureData: FigureData) => updateRegion(id, { figureData }),
		[updateRegion],
	);
	const handleAnnotationBlurIntensityChange = useCallback(
		(id: string, blurIntensity: number) => updateRegion(id, { blurIntensity }),
		[updateRegion],
	);
	const handleAnnotationBlurColorChange = useCallback(
		(id: string, blurColor: string) => updateRegion(id, { blurColor }),
		[updateRegion],
	);
	/** Mask edits: effect, settings and keyframes (see annotationMask.ts). */
	const handleAnnotationMaskEdit = useCallback(
		(id: string, edit: (region: AnnotationRegion) => AnnotationRegion) => {
			update("annotationRegions", (current) =>
				current.map((region) => (region.id === id ? edit(region) : region)),
			);
		},
		[update],
	);
	// A keyframed mask property gets a keyframe at the playhead instead of a new static value.
	const handleAnnotationPositionChange = useCallback(
		(id: string, position: { x: number; y: number }) =>
			handleAnnotationMaskEdit(id, (region) =>
				applyAnnotationRectEdit(region, { position }, editorPlayheadStore.getTime() * 1000),
			),
		[handleAnnotationMaskEdit],
	);
	const handleAnnotationSizeChange = useCallback(
		(id: string, size: { width: number; height: number }) =>
			handleAnnotationMaskEdit(id, (region) =>
				applyAnnotationRectEdit(region, { size }, editorPlayheadStore.getTime() * 1000),
			),
		[handleAnnotationMaskEdit],
	);
	const handleAnnotationTextFxChange = useCallback(
		(id: string, patch: Partial<AnnotationTextFx>) =>
			update("annotationRegions", (current) =>
				current.map((region) =>
					region.id === id ? patchRegionTextFx(region, patch) : region,
				),
			),
		[update],
	);
	const handleAnnotationTextPresetApply = useCallback(
		(id: string, presetId: string) =>
			update("annotationRegions", (current) =>
				current.map((region) =>
					region.id === id ? applyTextPresetToRegion(region, presetId) : region,
				),
			),
		[update],
	);

	return useMemo(
		() => ({
			handleAnnotationAdded,
			handleAnnotationSpanChange,
			handleAnnotationDelete,
			handleAnnotationContentChange,
			handleAnnotationTypeChange,
			handleAnnotationStyleChange,
			handleAnnotationFigureDataChange,
			handleAnnotationBlurIntensityChange,
			handleAnnotationBlurColorChange,
			handleAnnotationPositionChange,
			handleAnnotationSizeChange,
			handleAnnotationTextFxChange,
			handleAnnotationTextPresetApply,
			handleAnnotationMaskEdit,
		}),
		[
			handleAnnotationAdded,
			handleAnnotationSpanChange,
			handleAnnotationDelete,
			handleAnnotationContentChange,
			handleAnnotationTypeChange,
			handleAnnotationStyleChange,
			handleAnnotationFigureDataChange,
			handleAnnotationBlurIntensityChange,
			handleAnnotationBlurColorChange,
			handleAnnotationPositionChange,
			handleAnnotationSizeChange,
			handleAnnotationTextFxChange,
			handleAnnotationTextPresetApply,
			handleAnnotationMaskEdit,
		],
	);
}
