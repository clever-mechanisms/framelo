import { Dropdown } from "@heroui/react";
import { type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";
export function DropdownMenu({
	open,
	modal: _modal,
	...props
}: Omit<ComponentProps<typeof Dropdown>, "isOpen"> & { open?: boolean; modal?: boolean }) {
	return <Dropdown {...props} isOpen={open} />;
}
export function DropdownMenuTrigger({ children }: { children: ReactNode }) {
	return <>{children}</>;
}
export function DropdownMenuContent({
	children,
	align = "start",
	sideOffset = 8,
	...props
}: ComponentProps<typeof Dropdown.Popover> & {
	align?: "start" | "end" | "center";
	sideOffset?: number;
}) {
	return (
		<Dropdown.Popover
			{...props}
			placement={align === "center" ? "bottom" : `bottom ${align}`}
			offset={sideOffset}
		>
			<Dropdown.Menu aria-label="Actions">{children}</Dropdown.Menu>
		</Dropdown.Popover>
	);
}
export function DropdownMenuItem({
	onSelect,
	onClick,
	onAction,
	disabled,
	children,
	...props
}: Omit<ComponentProps<typeof Dropdown.Item>, "onSelect" | "onClick"> & {
	onClick?: () => void;
	onSelect?: (event: Event) => void;
	disabled?: boolean;
}) {
	return (
		<Dropdown.Item
			{...props}
			isDisabled={disabled}
			textValue={
				props.textValue ??
				(typeof children === "string" ? children : String(props.id ?? "Action"))
			}
			onAction={() => {
				onSelect?.(new Event("select"));
				onClick?.();
				onAction?.();
			}}
		>
			{children}
		</Dropdown.Item>
	);
}
export { Separator as DropdownMenuSeparator } from "@heroui/react";
/** A menu item's shortcut: plain muted text at the row's end, never a key chip (RULES.md "Menus"). */
export function DropdownMenuShortcut({ className, ...props }: ComponentProps<"span">) {
	return (
		<span
			{...props}
			className={cn("ms-auto ps-4 text-xs tabular-nums text-muted", className)}
		/>
	);
}
