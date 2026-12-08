import type { CursorMotionPresetId } from "@/lib/scene/cursor/cursorMotionPresets";
import type { CursorClickEffectStyle, CursorStyle } from "@/lib/scene/model/cursor";

export const CLICK_EFFECT_COLOR_OPTIONS = [
	"#2563EB",
	"#EF4444",
	"#F59E0B",
	"#22C55E",
	"#A855F7",
	"#EC4899",
	"#14B8A6",
	"#F97316",
] as const;

/** Click effects in the order the Clicks group lists them; labels are `settings.cursor.effects.<id>`. */
export const CURSOR_CLICK_EFFECT_OPTIONS: Array<{
	id: CursorClickEffectStyle;
	label: string;
	description: string;
}> = [
	{
		id: "none",
		label: "Off",
		description: "No click animation.",
	},
	{
		id: "ripple",
		label: "Ripple",
		description: "Rings spread out from every click.",
	},
	{
		id: "spotlight",
		label: "Spotlight",
		description: "A soft glow flashes around the pointer.",
	},
	{
		id: "echo",
		label: "Echo",
		description: "Two soft rings pulse outward.",
	},
];

type CursorStyleOption = { value: CursorStyle; label: string };

/**
 * The styles most recordings use, shown first. Labels are `settings.effects.cursorStyleOptions.<value>`.
 * Both lists fill whole rows of the three-column style grid.
 */
export const COMMON_CURSOR_STYLE_OPTIONS: CursorStyleOption[] = [
	{ value: "macos", label: "macOS" },
	{ value: "tahoe", label: "Golden Gate" },
	{ value: "windows11", label: "Windows 11" },
];

/** Less common styles, behind "More styles". */
export const MORE_CURSOR_STYLE_OPTIONS: CursorStyleOption[] = [
	{ value: "dot", label: "Dot" },
	{ value: "tahoe-inverted", label: "Golden Gate Inverted" },
	{ value: "figma", label: "Minimal" },
];

export const MOTION_PRESET_ORDER: CursorMotionPresetId[] = ["focused", "smooth"];

/** How the Cursor tab shows multipliers (size, effect size, bounce, sway, physics): "1.25×". */
export const formatCursorMultiplier = (value: number) => `${value.toFixed(2)}×`;
