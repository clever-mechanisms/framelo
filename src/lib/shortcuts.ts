export const SHORTCUT_ACTIONS = [
	"addZoom",
	"splitClip",
	"addAnnotation",
	"addKeyframe",
	"deleteSelected",
	"playPause",
] as const;

export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];

export interface ShortcutBinding {
	key: string;
	/** ⌘ */
	ctrl?: boolean;
	shift?: boolean;
	alt?: boolean;
}

export type ShortcutsConfig = Record<ShortcutAction, ShortcutBinding>;

type FixedShortcutId =
	| "cycleForward"
	| "cycleBackward"
	| "deleteSelected"
	| "panTimeline"
	| "zoomTimeline"
	| "dragWithoutSnapping"
	| "openPreferences";

export interface FixedShortcut {
	/**
	 * Also the label's key under `shortcuts.actions`. An id that is also a
	 * configurable action marks extra keys for that action.
	 */
	id: FixedShortcutId;
	/** English fallback for the translated label. */
	label: string;
	/**
	 * Every key combination that triggers it, shown as "A / B". All of them are
	 * reserved so no configurable shortcut can take them.
	 */
	bindings: ShortcutBinding[];
	/** "app" works everywhere; "editor" only in the editor. */
	scope: "editor" | "app";
}

/** App menu accelerator (⌘,). Reserved so no editor shortcut can shadow it. */
const OPEN_PREFERENCES_BINDING: ShortcutBinding = { key: ",", ctrl: true };

/** Pseudo key for the mouse wheel; no key event ever matches it. */
export const SCROLL_KEY = "scroll";

/** Pseudo key for a pointer drag (moving or resizing an annotation); no key event ever matches it. */
const DRAG_KEY = "drag";

export const FIXED_SHORTCUTS: FixedShortcut[] = [
	{
		id: "cycleForward",
		label: "Cycle annotations forward",
		bindings: [{ key: "tab" }],
		scope: "editor",
	},
	{
		id: "cycleBackward",
		label: "Cycle annotations backward",
		bindings: [{ key: "tab", shift: true }],
		scope: "editor",
	},
	{
		id: "deleteSelected",
		label: "Delete selected",
		bindings: [{ key: "delete" }, { key: "backspace" }],
		scope: "editor",
	},
	{
		id: "panTimeline",
		label: "Pan timeline",
		bindings: [{ key: SCROLL_KEY, shift: true }],
		scope: "editor",
	},
	{
		// The timeline zooms with ⌘.
		id: "zoomTimeline",
		label: "Zoom timeline",
		bindings: [{ key: SCROLL_KEY, ctrl: true }],
		scope: "editor",
	},
	{
		// Holding ⌘ while dragging an annotation skips the alignment guides.
		id: "dragWithoutSnapping",
		label: "Drag without snapping",
		bindings: [{ key: DRAG_KEY, ctrl: true }],
		scope: "editor",
	},
	{
		id: "openPreferences",
		label: "Open preferences",
		bindings: [OPEN_PREFERENCES_BINDING],
		scope: "app",
	},
];

export type ShortcutConflict =
	| { type: "configurable"; action: ShortcutAction }
	| { type: "fixed"; shortcut: FixedShortcut };

function bindingsEqual(a: ShortcutBinding, b: ShortcutBinding): boolean {
	return (
		a.key.toLowerCase() === b.key.toLowerCase() &&
		!!a.ctrl === !!b.ctrl &&
		!!a.shift === !!b.shift &&
		!!a.alt === !!b.alt
	);
}

export function findConflict(
	binding: ShortcutBinding,
	forAction: ShortcutAction,
	config: ShortcutsConfig,
): ShortcutConflict | null {
	for (const fixed of FIXED_SHORTCUTS) {
		if (fixed.bindings.some((b) => bindingsEqual(b, binding))) {
			return { type: "fixed", shortcut: fixed };
		}
	}
	for (const action of SHORTCUT_ACTIONS) {
		if (action !== forAction && bindingsEqual(config[action], binding)) {
			return { type: "configurable", action };
		}
	}
	return null;
}

export const DEFAULT_SHORTCUTS: ShortcutsConfig = {
	addZoom: { key: "z" },
	splitClip: { key: "c" },
	addAnnotation: { key: "a" },
	addKeyframe: { key: "f" },
	deleteSelected: { key: "d", ctrl: true },
	playPause: { key: " " },
};

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
	addZoom: "Add zoom",
	splitClip: "Split at playhead",
	addAnnotation: "Add annotation",
	addKeyframe: "Add keyframe",
	deleteSelected: "Delete selected",
	playPause: "Play / Pause",
};

export function matchesShortcut(e: KeyboardEvent, binding: ShortcutBinding): boolean {
	if (e.key.toLowerCase() !== binding.key.toLowerCase()) return false;

	if (e.metaKey !== !!binding.ctrl) return false;
	if (e.shiftKey !== !!binding.shift) return false;
	if (e.altKey !== !!binding.alt) return false;

	return true;
}

const KEY_LABELS: Record<string, string> = {
	" ": "Space",
	tab: "Tab",
	[SCROLL_KEY]: "Scroll",
	[DRAG_KEY]: "Drag",
	delete: "Del",
	backspace: "⌫",
	escape: "Esc",
	arrowup: "↑",
	arrowdown: "↓",
	arrowleft: "←",
	arrowright: "→",
};

/**
 * Keys named with a word rather than a symbol or letter, by their translation
 * id under `shortcuts.keys`. The UI passes their translated names as `keyNames`.
 */
export const WORD_KEYS = {
	space: " ",
	delete: "delete",
	scroll: SCROLL_KEY,
	drag: DRAG_KEY,
} as const;

/** A key's English name, as shown when no translation is passed. */
export function getDefaultKeyName(key: string): string {
	return KEY_LABELS[key] ?? key.toUpperCase();
}

/**
 * A binding as "⇧⌘Z", the system's own notation: Apple's modifier order ⌥⇧⌘ (the same order as
 * `formatGlobalHotkey`), symbols run together, a space before a key that is a word, as in
 * "⌘ Scroll". `keyNames` overrides key names, e.g. a translated "Scroll".
 */
export function formatBinding(
	binding: ShortcutBinding,
	keyNames?: Partial<Record<string, string>>,
): string {
	const parts: string[] = [];
	if (binding.alt) parts.push("⌥");
	if (binding.shift) parts.push("⇧");
	if (binding.ctrl) parts.push("⌘");
	const key = keyNames?.[binding.key] ?? getDefaultKeyName(binding.key);
	const modifiers = parts.join("");
	return modifiers && [...key].length > 1 ? `${modifiers} ${key}` : `${modifiers}${key}`;
}

/** All of a fixed shortcut's key combinations, e.g. "Del / ⌫". */
export function formatFixedShortcut(
	shortcut: FixedShortcut,
	keyNames?: Partial<Record<string, string>>,
): string {
	return shortcut.bindings.map((binding) => formatBinding(binding, keyNames)).join(" / ");
}

export function mergeWithDefaults(partial: Partial<ShortcutsConfig>): ShortcutsConfig {
	const merged = { ...DEFAULT_SHORTCUTS };
	for (const action of SHORTCUT_ACTIONS) {
		if (partial[action]) {
			merged[action] = partial[action];
		}
	}
	return merged;
}
