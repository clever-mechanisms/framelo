import type { ReactElement, ReactNode } from "react";
import { useCoordinatedPopover } from "./LaunchPopoverCoordinator";
import { DropdownItem, HudPopover, MenuSeparator } from "./PopoverScaffold";

const POPOVER_ID = "more";

export interface MoreMenuAction {
	id: string;
	label: string;
	icon: ReactNode;
	onSelect: () => void;
}

/** The recorder bar's ⋯ menu. Each inner array is a group, divided by a separator. */
export function MorePopover({
	trigger,
	groups,
}: {
	trigger: ReactElement;
	groups: MoreMenuAction[][];
}) {
	const popover = useCoordinatedPopover(POPOVER_ID);

	return (
		<HudPopover
			open={popover.open}
			onOpenChange={popover.onOpenChange}
			trigger={trigger}
			align="end"
			width="compact"
		>
			{groups.map((group, index) => (
				<fieldset key={group[0]?.id ?? index} className="min-w-auto">
					{index > 0 ? <MenuSeparator /> : null}
					{group.map((action) => (
						<DropdownItem
							key={action.id}
							icon={action.icon}
							onClick={() => {
								popover.close();
								action.onSelect();
							}}
						>
							{action.label}
						</DropdownItem>
					))}
				</fieldset>
			))}
		</HudPopover>
	);
}
