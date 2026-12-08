/** The editor inspector tabs, in rail order. */
export const EDITOR_EFFECT_SECTIONS = [
	"look",
	"zoom",
	"cursor",
	"camera",
	"captions",
	"keys",
	"audio",
] as const;

export type EditorEffectSection = (typeof EDITOR_EFFECT_SECTIONS)[number];

export const DEFAULT_EDITOR_EFFECT_SECTION: EditorEffectSection = "look";

/** Section ids used before the inspector was reorganised into labeled tabs. */
const LEGACY_EDITOR_SECTIONS = new Map<string, EditorEffectSection>([
	["scene", "look"],
	["frame", "look"],
	["crop", "look"],
	["settings", "look"],
	["webcam", "camera"],
	["caption", "captions"],
]);

function isEditorEffectSection(value: unknown): value is EditorEffectSection {
	return (
		typeof value === "string" && (EDITOR_EFFECT_SECTIONS as readonly string[]).includes(value)
	);
}

/** Maps a current or legacy section id to its tab, or `undefined` when it is unknown. */
export function migrateEditorEffectSection(value: unknown): EditorEffectSection | undefined {
	if (isEditorEffectSection(value)) return value;
	if (typeof value !== "string") return undefined;
	return LEGACY_EDITOR_SECTIONS.get(value);
}
