import type { ReactElement } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import { useCoordinatedPopover } from "./LaunchPopoverCoordinator";
import type { DeviceOption } from "./launchPopoverTypes";
import {
	CheckSlot,
	DropdownItem,
	HudPopover,
	MenuEmptyRow,
	MenuLabel,
	MicDeviceRow,
} from "./PopoverScaffold";

const POPOVER_ID = "mic";

export function MicPopover({
	trigger,
	disabled,
	microphoneEnabled,
	onDisableMicrophone,
	devices,
	microphoneDeviceId,
	selectedDeviceId,
	onSelectDevice,
}: {
	trigger: ReactElement;
	disabled?: boolean;
	microphoneEnabled: boolean;
	onDisableMicrophone: () => void;
	devices: DeviceOption[];
	microphoneDeviceId?: string;
	selectedDeviceId?: string;
	onSelectDevice: (deviceId: string) => void;
}) {
	const t = useScopedT("launch");
	const popover = useCoordinatedPopover(POPOVER_ID, disabled);

	return (
		<HudPopover
			open={popover.open}
			onOpenChange={popover.onOpenChange}
			trigger={trigger}
			align="start"
			width="wide"
		>
			<MenuLabel>{t("recording.microphone")}</MenuLabel>
			{devices.map((device) => (
				<MicDeviceRow
					key={device.deviceId}
					device={device}
					selected={
						microphoneEnabled &&
						(microphoneDeviceId === device.deviceId ||
							selectedDeviceId === device.deviceId)
					}
					onSelect={() => onSelectDevice(device.deviceId)}
				/>
			))}
			{devices.length === 0 && (
				<MenuEmptyRow>{t("recording.noMicrophonesFound")}</MenuEmptyRow>
			)}
			{/* "No microphone" is the last pick of the same list, so no separator. */}
			<DropdownItem
				icon={<CheckSlot selected={!microphoneEnabled} />}
				selected={!microphoneEnabled}
				onClick={() => {
					onDisableMicrophone();
					popover.close();
				}}
			>
				{t("recording.noMicrophone")}
			</DropdownItem>
		</HudPopover>
	);
}
