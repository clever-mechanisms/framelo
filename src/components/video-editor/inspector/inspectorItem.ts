import type { EditorEffectSection } from "@/lib/editorSections";
import type { EditTimeline } from "@/lib/scene/editTimeline";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import type { AudioRegion } from "@/lib/scene/model/audioTypes";
import type { CaptionCue } from "@/lib/scene/model/captions";
import type { ClipRegion } from "@/lib/scene/model/clips";
import { mapSourceTimeToTimelineTime } from "@/lib/scene/model/clips";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import { formatTimeLabel } from "../timeline/core/time";
import type { TimelineSelection, TimelineSelectionKind } from "../timeline/core/timelineSelection";

export type InspectorItemKind = TimelineSelectionKind;

export type InspectorSpan = { startMs: number; endMs: number };

type Spanned = InspectorSpan & { id: string };

/** A selected item of one kind, with its region as the timeline holds it. */
type ItemOf<K extends InspectorItemKind, R extends Spanned> = {
	kind: K;
	id: string;
	region: R;
	parentTab: EditorEffectSection;
	/** 1-based position among items of the same kind (annotations: of the same type), in timeline order. */
	index: number;
	/** Timeline time (captions are stored in recording time). */
	span: InspectorSpan;
};

/** The timeline item the inspector is editing, and the tab its breadcrumb leads back to. */
export type InspectorItem =
	| ItemOf<"zoom", ZoomRegion>
	| ItemOf<"clip", ClipRegion>
	| ItemOf<"audio", AudioRegion>
	| ItemOf<"caption", CaptionCue>
	| ItemOf<"annotation", AnnotationRegion>;

/** What an item panel receives: its item and the breadcrumb's way back. */
export type InspectorItemPanelProps<K extends InspectorItemKind> = {
	item: Extract<InspectorItem, { kind: K }>;
	/** Clears the selection and opens the given tab (the breadcrumb parent). */
	onBack: (tab: EditorEffectSection) => void;
};

/** The timeline items a selection can point at. */
export type InspectorRegions = Pick<
	EditTimeline,
	"zoomRegions" | "clipRegions" | "audioRegions" | "autoCaptions" | "annotationRegions"
>;

/**
 * Zooms, captions and audio regions belong to their own tab. Clips and annotations
 * open inside whichever tab was active, so the breadcrumb leads back to it.
 */
export function getInspectorItemParentTab(
	kind: InspectorItemKind,
	activeSection: EditorEffectSection,
): EditorEffectSection {
	switch (kind) {
		case "zoom":
			return "zoom";
		case "caption":
			return "captions";
		case "audio":
			return "audio";
		default:
			return activeSection;
	}
}

type Located<R> = { region: R; index: number };

function locate<R extends Spanned>(items: readonly R[], id: string): Located<R> | null {
	const ordered = [...items].sort((a, b) => a.startMs - b.startMs);
	const position = ordered.findIndex((item) => item.id === id);
	return position >= 0 ? { region: ordered[position], index: position + 1 } : null;
}

/** Annotations are numbered among those of the same type: "Text 1", "Arrow 2". */
function locateAnnotation(regions: readonly AnnotationRegion[], id: string) {
	const selected = regions.find((region) => region.id === id);
	if (!selected) return null;
	return locate(
		regions.filter((region) => region.type === selected.type),
		id,
	);
}

function spanOf({ startMs, endMs }: InspectorSpan): InspectorSpan {
	return { startMs, endMs };
}

function itemOf<K extends InspectorItemKind, R extends Spanned>(
	kind: K,
	parentTab: EditorEffectSection,
	found: Located<R> | null,
	span: (region: R) => InspectorSpan = spanOf,
): ItemOf<K, R> | null {
	if (!found) return null;
	const { region, index } = found;
	return { kind, id: region.id, region, parentTab, index, span: span(region) };
}

/** The selected item; null without a selection or when the item is not in the timeline. */
export function resolveInspectorItem(
	selection: TimelineSelection,
	regions: InspectorRegions,
	activeSection: EditorEffectSection,
): InspectorItem | null {
	if (!selection) return null;
	const { kind, id } = selection;
	const parentTab = getInspectorItemParentTab(kind, activeSection);
	switch (kind) {
		case "zoom":
			return itemOf(kind, parentTab, locate(regions.zoomRegions, id));
		case "clip":
			return itemOf(kind, parentTab, locate(regions.clipRegions, id));
		case "audio":
			return itemOf(kind, parentTab, locate(regions.audioRegions, id));
		case "annotation":
			return itemOf(kind, parentTab, locateAnnotation(regions.annotationRegions, id));
		case "caption":
			// Captions are stored in recording time; the breadcrumb shows timeline time.
			return itemOf(kind, parentTab, locate(regions.autoCaptions, id), (cue) => ({
				startMs: mapSourceTimeToTimelineTime(cue.startMs, regions.clipRegions),
				endMs: mapSourceTimeToTimelineTime(cue.endMs, regions.clipRegions),
			}));
	}
}

/** The file name an audio region is shown by, when its path has one. */
export function getAudioFileName(region: AudioRegion): string | undefined {
	return region.audioPath.split("/").pop() || undefined;
}

export function formatInspectorSpan(span: InspectorSpan) {
	return `${formatTimeLabel(span.startMs, 500)}–${formatTimeLabel(span.endMs, 500)}`;
}
