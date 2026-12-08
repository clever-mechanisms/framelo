import type { ReactElement } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import { COUNTDOWN_DELAY_OPTIONS } from "@/lib/recordingPreferences";
import { useCoordinatedPopover } from "./LaunchPopoverCoordinator";
import { CheckSlot, DropdownItem, HudPopover, MenuLabel } from "./PopoverScaffold";

const POPOVER_ID = "countdown";

export function CountdownPopover({
	trigger,
	countdownDelay,
	onSelectDelay,
}: {
	trigger: ReactElement;
	countdownDelay: number;
	onSelectDelay: (delay: number) => void;
}) {
	const t = useScopedT("launch");
	const popover = useCoordinatedPopover(POPOVER_ID);

	return (
		<HudPopover
			open={popover.open}
			onOpenChange={popover.onOpenChange}
			trigger={trigger}
			align="center"
			width="compact"
		>
			<MenuLabel>{t("recording.countdownDelay")}</MenuLabel>
			{COUNTDOWN_DELAY_OPTIONS.map((delay) => (
				<DropdownItem
					key={delay}
					icon={<CheckSlot selected={countdownDelay === delay} />}
					selected={countdownDelay === delay}
					onClick={() => {
						onSelectDelay(delay);
						popover.close();
					}}
				>
					{delay === 0
						? t("recording.countdownOff")
						: t("recording.countdownSeconds", `${delay}s`, { seconds: delay })}
				</DropdownItem>
			))}
		</HudPopover>
	);
}
