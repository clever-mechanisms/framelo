import type { EditorEffectSection } from "@/lib/editorSections";
import { AnnotationItemPanel } from "./AnnotationItemPanel";
import { AudioItemPanel } from "./AudioItemPanel";
import { AudioTab } from "./AudioTab";
import { CameraTab } from "./CameraTab";
import { CaptionItemPanel } from "./CaptionItemPanel";
import { CaptionsTab } from "./CaptionsTab";
import { ClipItemPanel } from "./ClipItemPanel";
import { ConnectedZoomTab } from "./ConnectedZoomTab";
import { CursorTab } from "./CursorTab";
import type { InspectorItem } from "./inspectorItem";
import { KeysTab } from "./KeysTab";
import { LookTab } from "./LookTab";
import { ZoomItemPanel } from "./ZoomItemPanel";

/**
 * Routes to the selected timeline item's panel, or else to the active tab. Each panel reads the
 * editor store itself (see `inspectorStore.ts`). `onSelectTab` clears the selection and opens a
 * tab (the rail and breadcrumbs use it).
 */
export function Inspector({
	item,
	activeSection,
	onSelectTab,
}: {
	item: InspectorItem | null;
	activeSection: EditorEffectSection;
	onSelectTab: (tab: EditorEffectSection) => void;
}) {
	if (item) {
		switch (item.kind) {
			case "annotation":
				return <AnnotationItemPanel item={item} onBack={onSelectTab} />;
			case "zoom":
				return <ZoomItemPanel item={item} onBack={onSelectTab} />;
			case "clip":
				return <ClipItemPanel item={item} onBack={onSelectTab} />;
			case "audio":
				return <AudioItemPanel item={item} onBack={onSelectTab} />;
			case "caption":
				return <CaptionItemPanel item={item} onBack={onSelectTab} />;
		}
	}

	switch (activeSection) {
		case "zoom":
			return <ConnectedZoomTab />;
		case "cursor":
			return <CursorTab />;
		case "camera":
			return <CameraTab />;
		case "captions":
			return <CaptionsTab />;
		case "keys":
			return <KeysTab />;
		case "audio":
			return <AudioTab />;
		default:
			return <LookTab />;
	}
}
