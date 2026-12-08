import { Separator, Switch, ToggleButton } from "@heroui/react";
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { AudioLevelMeter } from "@/components/ui/audio-level-meter";
import { Button } from "@/components/ui/button";
import { Check } from "@/components/ui/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAudioLevelMeter } from "@/hooks/useAudioLevelMeter";
import styles from "../LaunchWindow.module.css";
import "../launchTheme.css";
import { useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import { useHudInteraction } from "../contexts/HudInteractionContext";
import { describeDevice, hasDeviceRole } from "../recorderBarLabels";
import type { DeviceOption } from "./launchPopoverTypes";

/**
 * A menu row (RULES.md "Menus"): 32px, 8px corners inside the 6px menu inset, 13px regular
 * text, gray hover. Block-level `flex` rather than the buttons' own `inline-flex`, so rows
 * stack when the menu measures its content width instead of adding up. A chosen pick-one row
 * is marked by its check only, never a fill.
 */
const MENU_ROW =
	"flex h-8 w-full justify-start gap-2.5 rounded-lg px-2.5 text-sm font-normal data-[selected=true]:bg-transparent data-[selected=true]:text-foreground data-[selected=true]:hover:bg-default";

export function DropdownItem({
	onClick,
	selected,
	icon,
	children,
	trailing,
	className,
}: {
	onClick: () => void;
	selected?: boolean;
	icon: ReactNode;
	children: ReactNode;
	trailing?: ReactNode;
	className?: string;
}) {
	const content = (
		<>
			<IconSlot>
				{isValidElement(icon)
					? cloneElement(icon as ReactElement<{ weight?: string }>, {
							weight: selected ? "fill" : "regular",
						})
					: icon}
			</IconSlot>
			<span className="truncate">{children}</span>
			{trailing}
		</>
	);
	const rowClassName = cn(MENU_ROW, className);
	return selected === undefined ? (
		<Button variant="ghost" className={rowClassName} onClick={onClick}>
			{content}
		</Button>
	) : (
		<ToggleButton
			variant="ghost"
			isSelected={selected}
			className={rowClassName}
			onClick={onClick}
		>
			{content}
		</ToggleButton>
	);
}

/**
 * A row's leading icon box. Fixed at 16 px so every label starts at the same x,
 * whatever the icon (the toggle button's svg rule pulls icons in by 2 px a side).
 */
function IconSlot({ children }: { children: ReactNode }) {
	return <span className="flex size-4 shrink-0 items-center justify-center">{children}</span>;
}

/** Leading icon of a pick-one row: a check on the chosen row, nothing on the others. */
export function CheckSlot({ selected }: { selected: boolean }) {
	return selected ? <Check weight="bold" size={16} className="text-accent" /> : null;
}

export function MenuLabel({ children }: { children: ReactNode }) {
	return <div className={styles.ddLabel}>{children}</div>;
}

export function MenuSeparator() {
	return <Separator className="my-1 bg-[var(--launch-separator)]" />;
}

/** A muted, non-interactive line on the rows' text column, e.g. "No cameras found". */
export function MenuEmptyRow({ children }: { children: ReactNode }) {
	return (
		<div className="flex h-8 items-center gap-2.5 px-2.5 text-sm text-[var(--launch-text-muted)]">
			<IconSlot>{null}</IconSlot>
			<span className="truncate">{children}</span>
		</div>
	);
}

/** Extra classes for a menu row whose device name takes two lines. */
export const TWO_LINE_ROW = "h-auto min-h-8 py-1.5";

/**
 * A device's menu name. Chromium's "default" entry names its role, with the
 * device it follows on a second, muted line, so it never reads the same as that
 * device's own row and the device name is not cut short by a long role in any
 * language. Such rows need {@link TWO_LINE_ROW}.
 */
export function DeviceName({ device, className }: { device: DeviceOption; className?: string }) {
	const t = useScopedT("launch");
	const { role, name } = describeDevice(device);
	if (!role) {
		return (
			<span className={className} title={device.label}>
				{name}
			</span>
		);
	}
	return (
		<span
			className={cn("flex min-w-0 flex-col items-start leading-tight", className)}
			title={device.label}
		>
			<span className="max-w-full truncate">{t("recording.systemDefault")}</span>{" "}
			<span className="max-w-full truncate text-xs text-[var(--launch-text-muted)]">
				{name}
			</span>
		</span>
	);
}

/**
 * An on/off setting inside a menu: a switch at the row's end, so it never reads
 * as another pick in the list above it.
 */
export function MenuSwitchRow({
	checked,
	onCheckedChange,
	children,
}: {
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
	children: ReactNode;
}) {
	return (
		<Switch isSelected={checked} onChange={onCheckedChange} size="sm" className="flex w-full">
			<Switch.Content className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm font-normal hover:bg-default">
				<IconSlot>{null}</IconSlot>
				<span className="flex-1 truncate text-left">{children}</span>
				<Switch.Control>
					<Switch.Thumb />
				</Switch.Control>
			</Switch.Content>
		</Switch>
	);
}

export function MicDeviceRow({
	device,
	selected,
	onSelect,
}: {
	device: DeviceOption;
	selected: boolean;
	onSelect: () => void;
}) {
	// Each meter opens its own capture stream and AudioContext, so only the
	// device that will actually be recorded gets one.
	const { level } = useAudioLevelMeter({
		enabled: selected,
		deviceId: device.deviceId,
	});

	return (
		<ToggleButton
			variant="ghost"
			isSelected={selected}
			className={cn(MENU_ROW, hasDeviceRole(device) && TWO_LINE_ROW)}
			onClick={onSelect}
		>
			<IconSlot>
				<CheckSlot selected={selected} />
			</IconSlot>
			<DeviceName device={device} className="truncate flex-1 text-left" />
			{selected ? <AudioLevelMeter level={level} className="w-14 shrink-0" /> : null}
		</ToggleButton>
	);
}

/**
 * Gap between a recorder menu and the bar's outer edge. The menu is anchored to the control
 * that opened it, which sits the bar's inset (6px) plus its 1px border inside that edge.
 */
const MENU_OFFSET_FROM_CONTROL = 8 + 6 + 1;

export function HudPopover({
	open,
	onOpenChange,
	trigger,
	children,
	align = "center",
	width = "default",
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	trigger: ReactElement;
	children: ReactNode;
	align?: "start" | "center" | "end";
	/** "compact" for short option lists, "wide" for full device names. */
	width?: "compact" | "default" | "wide";
}) {
	const { onMouseEnter } = useHudInteraction();
	const widthClass = { compact: styles.menuCardCompact, default: "", wide: styles.menuCardWide }[
		width
	];
	return (
		<Popover open={open} onOpenChange={onOpenChange} modal={true}>
			<PopoverTrigger>{trigger}</PopoverTrigger>
			<PopoverContent
				className={`launch-theme p-1.5 ${styles.menuCard} ${widthClass} ${styles.electronNoDrag}`}
				data-hud-interactive
				unstyled
				side="top"
				align={align}
				sideOffset={MENU_OFFSET_FROM_CONTROL}
				avoidCollisions
				collisionPadding={10}
				usePortal={false}
				onMouseEnter={onMouseEnter}
			>
				{children}
			</PopoverContent>
		</Popover>
	);
}
