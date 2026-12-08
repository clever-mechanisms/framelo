import {
	ClosedCaptioning,
	Cursor,
	FrameCorners,
	Keyboard,
	MagnifyingGlassPlus,
	SpeakerHigh,
	VideoCamera,
} from "@/components/ui/icons";
import { EDITOR_EFFECT_SECTIONS, type EditorEffectSection } from "@/lib/editorSections";

type Translate = (key: string, fallback?: string, vars?: Record<string, string | number>) => string;

const TAB_LABELS: Record<EditorEffectSection, string> = {
	look: "Look",
	zoom: "Zoom",
	cursor: "Cursor",
	camera: "Camera",
	captions: "Captions",
	keys: "Keys",
	audio: "Audio",
};

const TAB_ICONS = {
	look: FrameCorners,
	zoom: MagnifyingGlassPlus,
	cursor: Cursor,
	camera: VideoCamera,
	captions: ClosedCaptioning,
	keys: Keyboard,
	audio: SpeakerHigh,
} satisfies Record<EditorEffectSection, unknown>;

/** Visible tab name; `t` is the app-wide translator (keys live in `settings.sections`). */
export function getInspectorTabLabel(t: Translate, tab: EditorEffectSection) {
	return t(`settings.sections.${tab}`, TAB_LABELS[tab]);
}

export function getInspectorTabs(t: Translate) {
	return EDITOR_EFFECT_SECTIONS.map((id) => ({
		id,
		label: getInspectorTabLabel(t, id),
		icon: TAB_ICONS[id],
	}));
}
