import type { ReactNode } from "react";
import { AppWindowIcon, BoundingBox, MonitorIcon } from "@/components/ui/icons";
import { useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import styles from "./LaunchWindow.module.css";
import { MarqueeText } from "./MarqueeText";
import { BarLabel } from "./RecorderBarButton";
import type { RecordingSourceKind } from "./recorderBarLabels";

/**
 * 32px segments in a 2px-inset track, so the switcher is 36px like every other bar control
 * and its corners stay concentric. The pressed segment is raised out of the track (the
 * segmented-control recipe); the other keeps foreground text, since muted text on the gray
 * track is too faint, with a muted icon.
 */
const SEGMENT_CLASS = cn(
	styles.electronNoDrag,
	"group h-8 min-h-8 min-w-0 shrink-0 gap-0 rounded-full px-2.5 font-medium text-foreground",
	"aria-[pressed=false]:bg-transparent aria-[pressed=false]:hover:bg-default-hover aria-[pressed=false]:[&_svg]:text-muted",
	"aria-pressed:bg-segment aria-pressed:shadow-segment aria-pressed:hover:bg-segment",
	"[&_svg]:size-4.5",
);

function Segment({
	selected,
	icon,
	label,
	marquee,
	title,
	ariaLabel,
	disabled,
	onPress,
}: {
	selected: boolean;
	icon: ReactNode;
	label: string;
	/** Scrolls a long name on hover instead of only cutting it short. */
	marquee: boolean;
	title: string;
	ariaLabel: string;
	disabled: boolean;
	onPress: () => void;
}) {
	return (
		<Button
			variant="ghost"
			aria-pressed={selected}
			disabled={disabled}
			aria-label={ariaLabel}
			title={title}
			className={SEGMENT_CLASS}
			onClick={onPress}
		>
			{icon}
			<BarLabel kind={selected ? "source" : "choice"} className="overflow-hidden">
				{marquee ? (
					<MarqueeText text={label} />
				) : (
					// Block, so its scrollWidth is the text's natural width.
					<span data-bar-label-measure className="block truncate">
						{label}
					</span>
				)}
			</BarLabel>
		</Button>
	);
}

/**
 * "What to record": a whole screen (or area) or a window. The screen segment
 * names the chosen or last screen and switches to it in one click; clicked
 * again, it opens the on-screen picker to choose another screen or draw an
 * area. The window segment always opens the picker, which highlights the
 * window under the cursor.
 */
export function RecordingSourceControl({
	selectedName,
	selectedKind,
	hasSelectedSource,
	lastScreen,
	disabled,
	onRecordScreen,
	onPickOnScreen,
	onSelectLastArea,
}: {
	selectedName: string;
	selectedKind: RecordingSourceKind;
	hasSelectedSource: boolean;
	/** The last screen or area picked, shown while a window is selected. */
	lastScreen: { name: string; kind: RecordingSourceKind } | null;
	disabled: boolean;
	onRecordScreen: () => void;
	onPickOnScreen: () => void;
	onSelectLastArea?: () => void;
}) {
	const t = useScopedT("launch");
	const windowSelected = hasSelectedSource && selectedKind === "window";
	const screenSelected = hasSelectedSource && !windowSelected;
	const screen = screenSelected
		? { name: selectedName, kind: selectedKind }
		: (lastScreen ?? { name: t("recording.screen"), kind: "screen" as const });
	const windowName = windowSelected ? selectedName : t("recording.window");

	return (
		<fieldset
			aria-label={t("recording.whatToRecord")}
			className="flex min-w-auto shrink-0 items-center gap-0.5 rounded-full bg-default p-0.5"
		>
			<Segment
				selected={screenSelected}
				icon={screen.kind === "area" ? <BoundingBox /> : <MonitorIcon />}
				label={screen.name}
				marquee={screenSelected}
				ariaLabel={screen.name}
				title={
					screenSelected
						? t("recording.chooseScreenOrArea")
						: t("recording.recordWholeScreen")
				}
				disabled={disabled}
				onPress={screenSelected ? onPickOnScreen : onRecordScreen}
			/>
			<Segment
				selected={windowSelected}
				icon={<AppWindowIcon />}
				label={windowName}
				marquee={windowSelected}
				ariaLabel={
					windowSelected
						? `${t("recording.window")}: ${selectedName}`
						: t("recording.window")
				}
				title={t("recording.chooseWindow")}
				disabled={disabled}
				onPress={onPickOnScreen}
			/>
			{onSelectLastArea && (
				<Segment
					selected={false}
					icon={<BoundingBox />}
					label={t("recording.lastArea", "Last area")}
					marquee={false}
					title={t("recording.lastArea", "Last area")}
					ariaLabel={t("recording.lastArea", "Last area")}
					disabled={disabled}
					onPress={onSelectLastArea}
				/>
			)}
		</fieldset>
	);
}
