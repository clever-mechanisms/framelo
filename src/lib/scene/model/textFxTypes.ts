export const TEXT_ANIMATIONS = [
	"none",
	"fade",
	"slideUp",
	"slideDown",
	"slideLeft",
	"slideRight",
	"pop",
	"zoom",
	"bounce",
	"wipe",
	"words",
	"letters",
	"tracking",
	"typewriter",
] as const;

export type TextAnimation = (typeof TEXT_ANIMATIONS)[number];

export interface TextAnimationSpec {
	animationIn: TextAnimation;
	animationOut: TextAnimation;
	/** Seconds. */
	animationInDuration: number;
	/** Seconds. */
	animationOutDuration: number;
}

/**
 * How a text annotation's background hugs the text. `line` is Framelo's
 * original per-line background; `box` and `pill` draw one shape behind the
 * whole laid-out block (Cap's box and pill).
 */
export const TEXT_BACKGROUND_SHAPES = ["line", "box", "pill"] as const;
export type TextBackgroundShape = (typeof TEXT_BACKGROUND_SHAPES)[number];

/**
 * Animation and look of a text annotation beyond its basic style. Absent on
 * every annotation that uses none of it, so old projects (and plain new text)
 * keep the original renderer untouched.
 */
export interface AnnotationTextFx extends TextAnimationSpec {
	uppercase: boolean;
	/** Px at the 1920-wide reference, like `style.fontSize`. */
	letterSpacing: number;
	/** Multiple of the font size. */
	lineHeight: number;
	/** Numeric weight (100-900) when the bold toggle can't express it; null follows `style.fontWeight`. */
	fontWeight: number | null;
	/** 0..1 drop-shadow strength. */
	shadow: number;
	/** 0..1 halo strength in the text colour. */
	glow: number;
	/** Outline px at the 1920-wide reference; 0 disables. */
	strokeWidth: number;
	strokeColor: string;
	/** Right-hand colour of a horizontal gradient that starts at the text colour. */
	gradientColor: string | null;
	backgroundShape: TextBackgroundShape;
}
