import { Button as HeroButton, type ButtonProps as HeroButtonProps } from "@heroui/react";
import { type ButtonHTMLAttributes, forwardRef } from "react";
import { cn } from "@/lib/utils";

type Variant =
	| "default"
	| "destructive"
	| "destructive-soft"
	| "outline"
	| "secondary"
	| "ghost"
	| "link";
export interface ButtonProps
	extends Omit<
			HeroButtonProps,
			"variant" | "size" | "className" | "children" | "render" | "style"
		>,
		Omit<ButtonHTMLAttributes<HTMLButtonElement>, keyof HeroButtonProps | "onChange"> {
	style?: import("react").CSSProperties;
	className?: string;
	children?: import("react").ReactNode;
	disabled?: boolean;
	variant?: Variant;
	/**
	 * Height (RULES.md "Controls"): 2xs 24 · xs 28 · sm 32 · default 36 · lg 40.
	 * `icon*` sizes are square icon-only buttons of the same heights.
	 */
	size?: Size;
	iconSize?: "default" | "sm" | "lg" | "xl";
	onPress?: HeroButtonProps["onPress"];
}
type Size = "default" | "sm" | "lg" | "xs" | "2xs" | "icon" | "icon-sm" | "icon-xs" | "icon-2xs";
const heroSize = {
	default: "md",
	sm: "sm",
	lg: "lg",
	xs: "sm",
	"2xs": "sm",
	icon: "md",
	"icon-sm": "sm",
	"icon-xs": "sm",
	"icon-2xs": "sm",
} as const;
/** Sizes below HeroUI's smallest (32px): height, padding, text and icon size. */
const smallSizeClass: Partial<Record<Size, string>> = {
	xs: "h-7 gap-1.5 px-2.5 text-xs [&_svg:not([class*=size-])]:size-3.5",
	"2xs": "h-6 gap-1 px-2 text-xs [&_svg:not([class*=size-])]:size-3.5",
	"icon-xs": "size-7 min-w-7 [&_svg:not([class*=size-])]:size-3.5",
	"icon-2xs": "size-6 min-w-6 [&_svg:not([class*=size-])]:size-3.5",
};
const variants = {
	default: "primary",
	destructive: "danger",
	"destructive-soft": "danger-soft",
	outline: "outline",
	secondary: "secondary",
	ghost: "ghost",
	link: "ghost",
} as const;
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
	{
		variant = "default",
		size = "default",
		iconSize = "default",
		disabled,
		isDisabled,
		className,
		title,
		...props
	},
	ref,
) {
	const shared = {
		...props,
		ref,
		title,
		"aria-label": props["aria-label"] ?? title,
		isDisabled: disabled ?? isDisabled,
		size: heroSize[size],
		isIconOnly: size.startsWith("icon"),
		className: cn(
			{
				"[&_svg:not([class*=size-])]:size-4": iconSize === "default",
				"[&_svg:not([class*=size-])]:size-3.5": iconSize === "sm",
				"[&_svg:not([class*=size-])]:size-5": iconSize === "lg",
				"[&_svg:not([class*=size-])]:size-6": iconSize === "xl",
			},
			smallSizeClass[size],
			variant === "link" && "h-auto p-0 underline underline-offset-4",
			className,
		),
	};
	return (
		<HeroButton
			{...shared}
			variant={
				props["aria-pressed"] === true && variant === "ghost"
					? "secondary"
					: variants[variant]
			}
		/>
	);
});
