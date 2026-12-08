import { Tag, TagGroup } from "@heroui/react";
import { type ComponentProps, createContext, type ReactNode, useContext } from "react";
import { cn } from "@/lib/utils";

type ChoiceVariant = "chips" | "segmented";
const VariantContext = createContext<ChoiceVariant>("chips");

/**
 * Track and segment of the `segmented` look (RULES.md "Controls"): one 32px gray track with
 * equal segments, the chosen one raised. For a single row of 2–4 short, mutually exclusive
 * options (Light/Dark/System, Wallpaper/Gradient/Color/Video).
 */
const SEGMENTED_LIST_CLASS = "flex w-full gap-0.5 rounded-lg bg-default p-0.5";
const SEGMENTED_ITEM_CLASS =
	"h-7 min-h-7 min-w-0 flex-1 rounded-md bg-transparent px-2 text-xs font-medium text-foreground shadow-none hover:bg-transparent data-[selected=true]:bg-segment data-[selected=true]:text-segment-foreground data-[selected=true]:shadow-segment data-[selected=true]:hover:bg-segment";

/** Mutually exclusive settings, with HeroUI's keyboard-accessible tag selection. */
export function ChoiceGroup({
	value,
	onValueChange,
	children,
	className,
	variant = "chips",
	...props
}: {
	value?: string;
	onValueChange?: (value: string) => void;
	children: ReactNode;
	className?: string;
	type?: "single";
	size?: "sm" | "md" | "lg";
	fullWidth?: boolean;
	/**
	 * `chips` (default): separate filled chips, the chosen one accent-tinted; use in grids.
	 * `segmented`: one track with equal segments; use for a single short row.
	 */
	variant?: ChoiceVariant;
	"aria-label"?: string;
}) {
	return (
		<VariantContext.Provider value={variant}>
			<TagGroup
				size={props.size ?? "md"}
				aria-label={props["aria-label"]}
				selectionMode="single"
				disallowEmptySelection
				// The grid's Escape handler doesn't see disallowEmptySelection: it would try to
				// clear the selection, fail, and still swallow the key, so a dialog never closes.
				escapeKeyBehavior="none"
				selectedKeys={value ? [value] : []}
				onSelectionChange={(keys) => {
					if (keys !== "all") {
						const key = Array.from(keys)[0];
						if (key !== undefined) onValueChange?.(String(key));
					}
				}}
			>
				<TagGroup.List
					className={
						variant === "segmented"
							? cn(SEGMENTED_LIST_CLASS, className)
							: (className ?? "flex flex-wrap gap-2")
					}
				>
					{children}
				</TagGroup.List>
			</TagGroup>
		</VariantContext.Provider>
	);
}
export function ChoiceItem({
	value,
	title,
	children,
	className,
	...props
}: Omit<ComponentProps<typeof Tag>, "id"> & {
	value: string;
	title?: string;
	"aria-label"?: string;
}) {
	const variant = useContext(VariantContext);
	return (
		<Tag
			{...props}
			id={value}
			textValue={
				props.textValue ??
				title ??
				(typeof children === "string" ? children : props["aria-label"])
			}
			className={cn(
				"min-h-8 justify-center",
				variant === "segmented" && SEGMENTED_ITEM_CLASS,
				typeof className === "string" ? className : undefined,
			)}
		>
			{children}
		</Tag>
	);
}
