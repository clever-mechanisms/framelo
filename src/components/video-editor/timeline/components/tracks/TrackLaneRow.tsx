import { useScopedT } from "@/contexts/I18nContext";
import Row from "../../Row";
import { CAPTION_LANE_TOP_PX } from "../../timelineLayout";
import { type TimelineTrackActions, TrackHeader, TrackHeaderButton } from "./TrackHeader";
import { TRACK_DESCRIPTORS, type TrackDescriptor } from "./trackDescriptors";
import type { TrackLane, TrackLaneContext } from "./trackLanes";

type TimelineT = ReturnType<typeof useScopedT>;

/** "Audio" for a single track, "Audio 1", "Audio 2" … once there are several. */
function getTrackName(name: string, index: number, count: number) {
	return count > 1 ? `${name} ${index + 1}` : name;
}

function getLaneName(descriptor: TrackDescriptor, lane: TrackLane, t: TimelineT) {
	if (!descriptor.name) return lane.sourceAudioTrack?.label ?? "";
	return getTrackName(t(...descriptor.name), lane.position, lane.count);
}

function getLaneHint(
	descriptor: TrackDescriptor,
	lane: TrackLane,
	t: TimelineT,
	trackActions: TimelineTrackActions | undefined,
) {
	const { hint } = descriptor;
	if (typeof hint !== "object") return hint;
	if (hint.firstLaneOnly && lane.position !== 0) return undefined;
	if (!hint.shortcutKey) return t(...hint.text);
	const key = trackActions ? hint.shortcutKey.get(trackActions) : hint.shortcutKey.fallback;
	return t(...hint.text, { key });
}

function TrackLaneHeader({
	descriptor,
	lane,
	trackActions,
}: {
	descriptor: TrackDescriptor;
	lane: TrackLane;
	trackActions?: TimelineTrackActions;
}) {
	const t = useScopedT("timeline");
	const { action } = descriptor;
	return (
		<TrackHeader
			label={getLaneName(descriptor, lane, t)}
			actions={
				trackActions && action ? (
					<TrackHeaderButton
						label={t(...action.label)}
						icon={action.icon}
						shortcut={action.shortcut?.(trackActions, lane)}
						onPress={() => action.press(trackActions, lane)}
					/>
				) : null
			}
		/>
	);
}

/** One timeline row, drawn as its kind's descriptor says. */
export function TrackLaneRow({ lane, context }: { lane: TrackLane; context: TrackLaneContext }) {
	const t = useScopedT("timeline");
	const descriptor = TRACK_DESCRIPTORS[lane.kind];
	const ghost = descriptor.ghost ? context.ghostLanes[descriptor.ghost] : undefined;
	const header = (
		<TrackLaneHeader descriptor={descriptor} lane={lane} trackActions={context.trackActions} />
	);
	return (
		<Row
			id={lane.rowId}
			caption={descriptor.caption}
			filmstrip={descriptor.filmstrip}
			compact={lane.compact}
			isEmpty={lane.items.length === 0}
			// The hover ghost already shows where a click adds one.
			hint={
				ghost?.canShowGhost
					? undefined
					: getLaneHint(descriptor, lane, t, context.trackActions)
			}
			{...ghost?.rowHandlers}
			header={
				lane.headerAboveCaptions ? (
					// Centred on the clip's band above the caption strip.
					<div className="w-full pt-1" style={{ height: CAPTION_LANE_TOP_PX }}>
						{header}
					</div>
				) : (
					header
				)
			}
		>
			<descriptor.Items lane={lane} context={context} ghost={ghost} />
		</Row>
	);
}
