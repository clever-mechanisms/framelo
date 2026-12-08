import { Kbd, Tooltip } from "@heroui/react";
import type { ComponentType, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { TimelineTrackActions } from "../../core/timelineTypes";

export type { TimelineTrackActions };

type IconComponent = ComponentType<{ className?: string }>;

/** Name of a timeline track plus its actions, shown in the left column of the row. */
export function TrackHeader({ label, actions }: { label: string; actions?: ReactNode }) {
	return (
		<div className="flex h-full w-full min-w-0 items-center gap-1 pe-3 ps-1">
			<span
				className="min-w-0 flex-1 truncate text-xs font-medium text-foreground"
				title={label}
			>
				{label}
			</span>
			{actions}
		</div>
	);
}

/** Small icon button in a track header. Its tooltip repeats the label and shows the shortcut. */
export function TrackHeaderButton({
	label,
	icon: Icon,
	shortcut,
	onPress,
}: {
	label: string;
	icon: IconComponent;
	shortcut?: string;
	onPress: () => void;
}) {
	return (
		<Tooltip delay={300} closeDelay={0}>
			<Button
				variant="ghost"
				size="icon-2xs"
				aria-label={shortcut ? `${label} (${shortcut})` : label}
				className="shrink-0 text-muted hover:text-foreground"
				onPress={onPress}
			>
				<Icon className="size-3.5" />
			</Button>
			<Tooltip.Content className="flex items-center gap-2 text-xs">
				<span>{label}</span>
				{shortcut ? <Kbd>{shortcut}</Kbd> : null}
			</Tooltip.Content>
		</Tooltip>
	);
}
