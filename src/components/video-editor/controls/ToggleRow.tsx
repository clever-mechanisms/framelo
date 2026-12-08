import { Description, Label } from "@heroui/react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { HINT_CLASS } from "./primitives";

/**
 * The inspector's on/off row: a label sized like the slider labels next to it,
 * an optional one-line explanation, and the switch on the right.
 */
export function ToggleRow({
	label,
	description,
	checked,
	onCheckedChange,
	disabled,
	className,
}: {
	label: string;
	description?: string;
	checked: boolean;
	onCheckedChange?: (checked: boolean) => void;
	disabled?: boolean;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"flex justify-between gap-4",
				// A wrapped explanation keeps the switch level with the label.
				description ? "items-start" : "items-center",
				className,
			)}
		>
			<div className="flex min-w-0 flex-col gap-0.5">
				<Label className="text-xs font-medium">{label}</Label>
				{description ? (
					<Description className={HINT_CLASS}>{description}</Description>
				) : null}
			</div>
			<Switch
				className={cn("shrink-0", description && "mt-0.5")}
				aria-label={label}
				checked={checked}
				disabled={disabled}
				onCheckedChange={onCheckedChange}
			/>
		</div>
	);
}
