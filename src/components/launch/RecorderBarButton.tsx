import { createContext, forwardRef, type ReactNode, useContext } from "react";
import { CaretDown, DotsThree } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "../ui/button";
import { BAR_LABEL_ATTRIBUTE } from "./hooks/useRecorderBarDensity";
import styles from "./LaunchWindow.module.css";
import {
	getRecorderBarLabelMaxWidth,
	RECORDER_BAR_LABEL_GAP,
	type RecorderBarDensity,
	type RecorderBarLabelKind,
} from "./recorderBarDensity";

export const RecorderBarDensityContext = createContext<RecorderBarDensity>("full");

/**
 * States of a transparent bar control (RULES.md "Interaction states"): a light tint on hover
 * that never reads as "on", and the pressed fill while its menu is open. Quiet controls
 * (inputs that are off, ⋯, discard) are also muted at rest.
 */
export const BAR_GHOST_CLASS = "hover:bg-default/50 aria-expanded:bg-default";
export const QUIET_CONTROL_CLASS = cn(
	BAR_GHOST_CLASS,
	"text-muted hover:text-foreground aria-expanded:text-foreground",
);

/** An input that is on: foreground text on the quiet control fill, one step darker when open. */
const ON_CONTROL_CLASS =
	"bg-default text-foreground hover:bg-default-hover aria-expanded:bg-default-hover";

/**
 * Text of a recorder bar control. Its width follows the bar density; it stays
 * in the DOM while hidden so the density can measure it.
 */
export function BarLabel({
	kind,
	className,
	children,
}: {
	kind: RecorderBarLabelKind;
	className?: string;
	children: ReactNode;
}) {
	const maxWidth = getRecorderBarLabelMaxWidth(kind, useContext(RecorderBarDensityContext));
	return (
		<span
			{...{ [BAR_LABEL_ATTRIBUTE]: kind }}
			aria-hidden={maxWidth === 0 || undefined}
			className={cn("block min-w-0 truncate text-left", className)}
			style={{
				// Status words are never cut short.
				maxWidth: Number.isFinite(maxWidth) ? maxWidth : undefined,
				marginLeft: maxWidth === 0 ? 0 : RECORDER_BAR_LABEL_GAP,
			}}
		>
			{children}
		</span>
	);
}

interface RecorderPillProps extends Omit<ButtonProps, "children" | "variant" | "size"> {
	icon: ReactNode;
	label: ReactNode;
	labelKind: RecorderBarLabelKind;
	/** Filled while the input it controls is on; muted while it is off. */
	active?: boolean;
	/** Shows a caret: the pill opens a menu. */
	menu?: boolean;
}

/** A labeled recorder bar control: icon, short text and an optional menu caret. */
export const RecorderPill = forwardRef<HTMLButtonElement, RecorderPillProps>(function RecorderPill(
	{ icon, label, labelKind, active = false, menu = false, className, ...props },
	ref,
) {
	return (
		<Button
			{...props}
			ref={ref}
			variant={active ? "secondary" : "ghost"}
			className={cn(
				styles.electronNoDrag,
				"min-w-0 shrink-0 gap-0 px-2.5 font-medium",
				active ? ON_CONTROL_CLASS : QUIET_CONTROL_CLASS,
				className,
			)}
		>
			<span className="shrink-0 [&_svg]:size-4.5">{icon}</span>
			<BarLabel kind={labelKind}>{label}</BarLabel>
			{menu ? (
				<CaretDown aria-hidden="true" className="ml-1 size-3 shrink-0 text-muted" />
			) : null}
		</Button>
	);
});

/** The ⋯ button that opens the recorder bar's More menu. */
export const MoreButton = forwardRef<HTMLButtonElement, Omit<ButtonProps, "children">>(
	function MoreButton({ className, ...props }, ref) {
		return (
			<Button
				{...props}
				ref={ref}
				variant="ghost"
				size="icon"
				className={cn(styles.electronNoDrag, QUIET_CONTROL_CLASS, className)}
			>
				<DotsThree weight="bold" className="size-4.5" />
			</Button>
		);
	},
);
