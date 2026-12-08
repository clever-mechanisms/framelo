import { cn } from "@/lib/utils";
import { Toaster } from "../ui/toast";
import { LaunchWindow } from "./LaunchWindow";
import { useLaunchPopoverCoordinator } from "./popovers/LaunchPopoverCoordinator";

export default function HudWindow() {
	return (
		<LaunchWindow>
			<HudToaster />
		</LaunchWindow>
	);
}

/**
 * The idle HUD window is only slightly larger than the bar, so toasts sit above the bar
 * instead of on top of it, which is where the bar's menus open. A toast can stay up until
 * it is answered (an unfinished recording), so it steps aside while a menu is open and
 * comes back when the menu closes.
 */
function HudToaster() {
	const { openId } = useLaunchPopoverCoordinator();
	return (
		<Toaster
			className={cn(
				"bottom-28 transition-[opacity,visibility] duration-150 ease-out",
				openId === null ? "pointer-events-auto" : "pointer-events-none invisible opacity-0",
			)}
		/>
	);
}
