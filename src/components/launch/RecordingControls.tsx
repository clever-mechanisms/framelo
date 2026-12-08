import { Tooltip } from "@heroui/react";
import { useIsPresent } from "motion/react";
import {
	ArrowCounterClockwise,
	MicrophoneIcon,
	MicrophoneSlashIcon,
	PauseIcon,
	PlayIcon,
	Trash,
} from "@/components/ui/icons";
import { Separator } from "@/components/ui/separator";
import { useScopedT } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";
import styles from "./LaunchWindow.module.css";
import { MicWaveform } from "./MicWaveform";
import { type MoreMenuAction, MorePopover } from "./popovers/MorePopover";
import { BAR_GHOST_CLASS, MoreButton, QUIET_CONTROL_CLASS } from "./RecorderBarButton";

const TIMER_SIZER_DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

interface RecordingControlsProps {
	paused: boolean;
	microphoneEnabled: boolean;
	/** The recording's microphone; absent for the system default. */
	microphoneDeviceId?: string;
	elapsed: number;
	onPauseResume: () => void;
	onRestart: () => void;
	onStopRecording: () => void;
	onCancelRecording: () => void;
	formatTime: (seconds: number) => string;
	moreActions: MoreMenuAction[][];
}

export function RecordingControls({
	paused,
	microphoneEnabled,
	microphoneDeviceId,
	elapsed,
	onPauseResume,
	onRestart,
	onStopRecording,
	onCancelRecording,
	formatTime,
	moreActions,
}: RecordingControlsProps) {
	const t = useScopedT("launch");
	// False while the bar fades out after Stop, so the waveform lets go of the mic at once.
	const isPresent = useIsPresent();
	const noDrag = styles.electronNoDrag;
	// One glyph size and style for the bar's actions: 18px outline (RULES.md "Icons").
	const actionClass = `${noDrag} ${BAR_GHOST_CLASS} gap-2 px-3 [&_svg]:size-4.5`;
	const microphoneStatus = `${t("recording.microphone")}: ${t(microphoneEnabled ? "recording.on" : "recording.off")}`;
	return (
		<fieldset
			aria-label={t("recording.recordingControls")}
			className="flex min-w-auto items-center gap-1.5"
		>
			<div className="flex items-center gap-2 pl-1.5 pr-1">
				{/* Blinks with the once-a-second timer: an infinite CSS animation kept the
				    HUD compositing 60 frames a second for the whole recording. */}
				<span
					aria-hidden="true"
					className={`size-2 rounded-full ${paused ? "bg-warning" : "bg-danger"}`}
					style={paused || elapsed % 2 === 0 ? undefined : { opacity: 0.25 }}
				/>
				<span
					role="timer"
					aria-live="off"
					aria-label={`${paused ? t("recording.paused") : t("recording.recordingInProgress")}: ${formatTime(elapsed)}`}
					className="grid text-sm font-semibold tabular-nums text-foreground"
				>
					{/* The bundled DM Sans has no tabular figures, so the bar's width followed the
					    digits and the centered bar shifted every second. Every digit's copy of
					    the time sits invisibly in the same cell and holds the widest width. */}
					{TIMER_SIZER_DIGITS.map((digit) => (
						<span
							key={digit}
							aria-hidden="true"
							className="invisible col-start-1 row-start-1"
						>
							{formatTime(elapsed).replaceAll(/\d/g, digit)}
						</span>
					))}
					<span className="col-start-1 row-start-1">{formatTime(elapsed)}</span>
				</span>
				{/* The amber dot carries the warning color; the word stays readable on light. */}
				{paused && (
					<span className="text-sm font-medium text-muted">
						{t("recording.pausedStatus")}
					</span>
				)}
				<Tooltip>
					<Tooltip.Trigger
						role="img"
						tabIndex={0}
						aria-label={microphoneStatus}
						className="flex h-6 min-w-6 items-center justify-center gap-1 rounded-full px-0.5 text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
					>
						{microphoneEnabled ? (
							<>
								<MicrophoneIcon weight="fill" className="size-4.5" />
								<MicWaveform
									deviceId={microphoneDeviceId}
									live={!paused && isPresent}
								/>
							</>
						) : (
							<MicrophoneSlashIcon className="size-4.5" />
						)}
					</Tooltip.Trigger>
					<Tooltip.Content>{t("recording.micToggleDisabledTip")}</Tooltip.Content>
				</Tooltip>
			</div>
			<Separator
				orientation="vertical"
				className="mx-1 h-6 self-center bg-[var(--launch-separator)]"
			/>
			<Button variant="ghost" className={actionClass} onPress={onPauseResume}>
				{paused ? <PlayIcon /> : <PauseIcon />}
				{paused ? t("recording.resume") : t("recording.pause")}
			</Button>
			<Tooltip>
				<Button variant="ghost" className={actionClass} onPress={onRestart}>
					<ArrowCounterClockwise />
					{t("recording.restart")}
				</Button>
				<Tooltip.Content>{t("recording.restartHint")}</Tooltip.Content>
			</Tooltip>
			<Button
				variant="destructive"
				className={`${noDrag} gap-2 px-4 font-semibold`}
				onPress={onStopRecording}
			>
				<span aria-hidden="true" className="size-2.5 rounded-xs bg-current" />
				{t("recording.stopAndEdit")}
			</Button>
			<Tooltip>
				<Button
					variant="ghost"
					size="icon"
					className={cn(noDrag, QUIET_CONTROL_CLASS, "hover:text-danger")}
					onPress={onCancelRecording}
					aria-label={t("recording.discard")}
				>
					<Trash className="size-4.5" />
				</Button>
				<Tooltip.Content>{t("recording.discard")}</Tooltip.Content>
			</Tooltip>
			<MorePopover
				groups={moreActions}
				trigger={<MoreButton aria-label={t("recording.more")} />}
			/>
		</fieldset>
	);
}
