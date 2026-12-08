import type { ComponentType } from "react";
import { Plus, Question } from "@/components/ui/icons";
import type { GhostLaneKind } from "../viewport/useGhostLane";
import type { TimelineTrackActions } from "./TrackHeader";
import {
	AnnotationLaneItems,
	AudioLaneItems,
	CaptionLaneItems,
	SourceAudioLaneItems,
	type TrackItemsProps,
	VideoLaneItems,
	ZoomLaneItems,
} from "./trackLaneItems";
import type { TrackKind, TrackLane } from "./trackLanes";

/** A key in the timeline namespace and its English fallback. */
type TrackText = readonly [key: string, fallback: string];

/** The button in a track's header. */
interface TrackAction {
	label: TrackText;
	icon: ComponentType<{ className?: string }>;
	shortcut?: (actions: TimelineTrackActions, lane: TrackLane) => string | undefined;
	press: (actions: TimelineTrackActions, lane: TrackLane) => void;
}

/** The text an empty lane shows. */
interface TrackHint {
	text: TrackText;
	/** Fills {{key}}: the shortcut's label, or the default key until shortcuts are known. */
	shortcutKey?: { get: (actions: TimelineTrackActions) => string; fallback: string };
	/** Only the first lane of a kind shows it. */
	firstLaneOnly?: boolean;
}

/** How one kind of timeline row looks and what its header does. */
export interface TrackDescriptor {
	/** The header's name; null when each lane names itself (recorded audio tracks). */
	name: TrackText | null;
	action?: TrackAction;
	/** A plain string is shown as is. */
	hint?: string | TrackHint;
	/** The lane shows an add ghost under the pointer and adds on click. */
	ghost?: GhostLaneKind;
	/** Row flags: the caption overlay strip, or the filmstrip-height video row. */
	caption?: boolean;
	filmstrip?: boolean;
	Items: ComponentType<TrackItemsProps>;
}

export const TRACK_DESCRIPTORS: Record<TrackKind, TrackDescriptor> = {
	caption: {
		name: ["tracks.captions", "Captions"],
		action: {
			label: ["tracks.addCaption", "Add caption at playhead"],
			icon: Plus,
			press: (actions) => actions.onAddCaption(),
		},
		ghost: "caption",
		caption: true,
		Items: CaptionLaneItems,
	},
	video: {
		name: ["tracks.video", "Video"],
		action: {
			label: ["tracks.cuttingHelp", "How cutting works"],
			icon: Question,
			press: (actions) => actions.onOpenCuttingHelp(),
		},
		hint: "Press C to split clip",
		filmstrip: true,
		Items: VideoLaneItems,
	},
	sourceAudio: {
		name: null,
		Items: SourceAudioLaneItems,
	},
	zoom: {
		name: ["tracks.zoom", "Zoom"],
		action: {
			label: ["tracks.addZoom", "Add zoom at playhead"],
			icon: Plus,
			shortcut: (actions) => actions.shortcuts.addZoom,
			press: (actions) => actions.onAddZoom(),
		},
		hint: {
			text: ["tracks.zoomHint", "Click or press {{key}} to add a zoom"],
			shortcutKey: { get: (actions) => actions.shortcuts.addZoom, fallback: "Z" },
		},
		ghost: "zoom",
		Items: ZoomLaneItems,
	},
	annotation: {
		name: ["tracks.annotations", "Text and shapes"],
		action: {
			label: ["tracks.addAnnotation", "Add text, arrow, image or blur"],
			icon: Plus,
			// The shortcut adds to the first track only.
			shortcut: (actions, lane) =>
				lane.trackIndex === 0 ? actions.shortcuts.addAnnotation : undefined,
			press: (actions, lane) => actions.onAddAnnotation(lane.trackIndex),
		},
		hint: {
			text: ["tracks.annotationHint", "Press {{key}} or + to add text and shapes"],
			shortcutKey: { get: (actions) => actions.shortcuts.addAnnotation, fallback: "A" },
			firstLaneOnly: true,
		},
		Items: AnnotationLaneItems,
	},
	audio: {
		name: ["tracks.audio", "Audio"],
		action: {
			label: ["tracks.addAudio", "Add audio file"],
			icon: Plus,
			press: (actions, lane) => actions.onAddAudio(lane.trackIndex),
		},
		hint: { text: ["tracks.audioHint", "Click + to add an audio file"], firstLaneOnly: true },
		Items: AudioLaneItems,
	},
};
