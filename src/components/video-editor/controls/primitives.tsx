import { Switch as HeroSwitch, Label, Separator } from "@heroui/react";
import type { ComponentType, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Trash } from "@/components/ui/icons";
import { cn } from "@/lib/utils";

/** Group title (RULES.md "Type"): 13px semibold foreground. */
function SectionLabel({ children }: { children: ReactNode }) {
	return <Label className="text-sm font-semibold text-foreground">{children}</Label>;
}

/** Hint or description under a control (RULES.md "Type"): 12px muted, snug leading. */
export const HINT_CLASS = "text-xs leading-snug text-muted";

/**
 * Height of a field inside the inspector (RULES.md "Controls"): Select triggers and inputs are
 * 32px, like the buttons and chips next to them (HeroUI's trigger is 36px+ by default).
 */
export const FIELD_32_CLASS = "h-8 min-h-8 py-1";

/**
 * A tab's column of groups (RULES.md "Spacing"): 32px between groups, so a group break reads
 * clearly against the 16px between rows. Use it instead of a hand-written `flex gap-*`.
 */
export function InspectorStack({
	children,
	className,
}: {
	children: ReactNode;
	className?: string;
}) {
	return <div className={cn("flex flex-col gap-8", className)}>{children}</div>;
}

/**
 * A label on the left and its control in a fixed 176px column on the right, so selects and
 * color chips start at the same x in every tab. A long label wraps, and a single long word
 * (German "Seitenverhältnis") hyphenates or breaks inside the label; the control never moves.
 */
export function FieldRow({
	label,
	labelId,
	children,
	className,
}: {
	label: ReactNode;
	/** Id for the label, to name the control with `aria-labelledby`. */
	labelId?: string;
	children: ReactNode;
	className?: string;
}) {
	return (
		<div className={cn("flex min-h-8 items-center justify-between gap-3", className)}>
			<Label
				id={labelId}
				className="min-w-0 hyphens-auto wrap-break-word text-xs font-medium"
			>
				{label}
			</Label>
			<div className="flex w-44 shrink-0 justify-end">{children}</div>
		</div>
	);
}

/**
 * The inspector's one empty-state block (RULES.md "Empty and loading states", compact for a
 * 280px column): an inset card with a 36px icon tile, an optional 13/500 title and a 12px muted
 * description. Used for an empty list (zooms, music) and for missing footage or sound.
 * The card is the PreferenceGroup recipe (hairline, surface in light, surface-secondary in dark),
 * so the muted description sits on a surface and keeps AA contrast (RULES.md "Text color").
 * `active` tints the tile when the card describes something present (linked camera footage).
 */
export function InspectorEmptyState({
	icon: Icon,
	title,
	description,
	active = false,
	titleTooltip,
}: {
	icon: ComponentType<{ className?: string }>;
	title?: ReactNode;
	description: ReactNode;
	active?: boolean;
	/** Full text for a title that may be cut off (a file name). */
	titleTooltip?: string;
}) {
	return (
		<div className="flex items-center gap-3 rounded-xl border border-separator bg-surface p-3 dark:bg-surface-secondary">
			<span
				aria-hidden="true"
				className={cn(
					"flex size-9 shrink-0 items-center justify-center rounded-xl",
					// The empty-state tile fill on the white card; dark: the control fill, one step up.
					active
						? "bg-accent-soft text-accent"
						: "bg-default/50 text-muted dark:bg-default",
				)}
			>
				<Icon className="size-4" />
			</span>
			<div className="flex min-w-0 flex-1 flex-col gap-0.5">
				{title ? (
					<div
						className="truncate text-sm font-medium text-foreground"
						title={titleTooltip}
					>
						{title}
					</div>
				) : null}
				<div className={cn(HINT_CLASS, "text-pretty")}>{description}</div>
			</div>
		</div>
	);
}

/**
 * A selectable row in an inspector list (zooms, audio files): same inset, hover, focus and
 * radius everywhere. `-mx-2` keeps the row's content on the group's left edge.
 */
export const LIST_ROW_CLASS =
	"-mx-2 flex min-h-9 w-[calc(100%+1rem)] items-center gap-2.5 rounded-lg px-2 text-left text-sm transition-colors duration-150 hover:bg-default/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

/** A titled group of controls inside an inspector tab ("Background", "Frame", "Clicks"). */
export function InspectorGroup({
	title,
	action,
	children,
	className,
}: {
	title?: ReactNode;
	/** Right-aligned control next to the title, usually a Reset button. */
	action?: ReactNode;
	children: ReactNode;
	className?: string;
}) {
	return (
		<section className={cn("flex flex-col gap-4", className)}>
			{(title || action) && (
				// Title to first row is 12px; rows are 16px apart.
				<div className="-mb-1 flex min-h-7 items-center justify-between gap-3">
					{title ? <SectionLabel>{title}</SectionLabel> : <span />}
					{action}
				</div>
			)}
			{children}
		</section>
	);
}

/**
 * Classes for a text choice in a segmented control (`ChoiceItem` in an even grid). A label too
 * long for one line wraps centered and the chip grows, so neighbours stay the same height.
 */
export const SEGMENT_ITEM_CLASS = "h-auto min-w-0 px-1.5 py-1.5 text-center text-xs leading-tight";

export function ResetButton({
	onClick,
	label,
	ariaLabel,
}: {
	onClick: () => void;
	label: string;
	/** Accessible name when the visible "Reset" needs more context, e.g. "Reset crop". */
	ariaLabel?: string;
}) {
	return (
		<Button
			variant="ghost"
			size="xs"
			className="-me-2 text-muted hover:text-foreground"
			type="button"
			aria-label={ariaLabel}
			onClick={onClick}
		>
			{label}
		</Button>
	);
}

/**
 * Classes for a group styling what the tab's header switch hides (cursor, camera, captions):
 * dimmed while the switch is off, still editable so it can be set up before turning it on.
 * Opacity only, no grayscale: the selected chip keeps its accent tint, so it still reads as
 * the selected one rather than the faintest. Apply it to every group below the switch.
 */
export function switchedOffGroupClass(isOff: boolean) {
	return cn("transition-opacity duration-150", isOff && "opacity-60");
}

/**
 * Header actions of a tab that can be switched off (Cursor, Camera, Captions): Reset, a divider,
 * then the on/off switch with a visible "Show" label, so the two never read as one control.
 */
export function ShowSwitchHeaderActions({
	resetLabel,
	onReset,
	showLabel,
	showAriaLabel,
	checked,
	onCheckedChange,
}: {
	resetLabel: string;
	onReset: () => void;
	/** Visible label next to the switch ("Show"). */
	showLabel: string;
	/** Accessible name saying what the switch shows ("Show cursor"); starts with the visible label. */
	showAriaLabel: string;
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
}) {
	return (
		<div className="flex items-center gap-2">
			<ResetButton label={resetLabel} onClick={onReset} />
			<Separator orientation="vertical" className="h-4 shrink-0 self-center" />
			<HeroSwitch aria-label={showAriaLabel} isSelected={checked} onChange={onCheckedChange}>
				<HeroSwitch.Content className="cursor-pointer gap-2">
					<span className="text-xs font-medium text-foreground">{showLabel}</span>
					<HeroSwitch.Control>
						<HeroSwitch.Thumb />
					</HeroSwitch.Control>
				</HeroSwitch.Content>
			</HeroSwitch>
		</div>
	);
}

/** Footer button removing the selected timeline item: quiet until hovered, danger text. */
export function DeleteItemButton({ label, onClick }: { label: string; onClick: () => void }) {
	return (
		<Button
			onClick={onClick}
			variant="ghost"
			size="sm"
			className="w-full text-danger hover:bg-danger-soft"
		>
			<Trash className="size-4" />
			{label}
		</Button>
	);
}
