import type { ComponentProps } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import type { ClipRegion } from "@/lib/scene/model/clips";
import CaptionListPanel from "../captions/CaptionListPanel";
import { useEditingController } from "../controllers/editorControllers";
import { DeleteItemButton } from "../controls/primitives";
import { useEditorTimeline } from "../state/editorStore";
import { usePlayheadSourceTimeMs } from "../videoPlayback/playheadBound";
import { InspectorBreadcrumb } from "./InspectorHeader";
import { InspectorPanel } from "./InspectorPanel";
import type { InspectorItemPanelProps } from "./inspectorItem";

type PlayheadCaptionListPanelProps = Omit<
	ComponentProps<typeof CaptionListPanel>,
	"currentTimeMs"
> & { clipRegions: ClipRegion[] };

function PlayheadCaptionListPanel({ clipRegions, ...props }: PlayheadCaptionListPanelProps) {
	const currentTimeMs = usePlayheadSourceTimeMs(clipRegions);
	return <CaptionListPanel {...props} currentTimeMs={currentTimeMs} />;
}

/** The selected caption: text, timing, split, merge and delete. */
export function CaptionItemPanel({ item, onBack }: InspectorItemPanelProps<"caption">) {
	const { autoCaptions, clipRegions } = useEditorTimeline().edit;
	const { captionCommands } = useEditingController();
	const tSettings = useScopedT("settings");
	return (
		<InspectorPanel
			tab="caption-item"
			header={<InspectorBreadcrumb item={item} onBack={onBack} />}
			footer={
				<DeleteItemButton
					label={tSettings("captions.editor.deleteCaption", "Delete caption")}
					onClick={() => captionCommands.handleCaptionDelete(item.id)}
				/>
			}
		>
			<PlayheadCaptionListPanel
				cues={autoCaptions}
				selectedCaptionId={item.id}
				clipRegions={clipRegions}
				onBeginCaptionEdit={captionCommands.handleBeginCaptionEdit}
				onCaptionTextEdit={captionCommands.handleCaptionTextEdit}
				onCaptionRetime={captionCommands.handleCaptionRetime}
				onCaptionSplit={captionCommands.handleCaptionSplit}
				onCaptionMerge={captionCommands.handleCaptionMerge}
			/>
		</InspectorPanel>
	);
}
