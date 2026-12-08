import { ArrowClockwiseIcon } from "@/components/ui/icons";
import { Separator } from "@/components/ui/separator";
import type { useScopedT } from "../../contexts/I18nContext";
import type { useMicrophoneDevices } from "../../hooks/useMicrophoneDevices";
import type { useScreenRecorder } from "../../hooks/useScreenRecorder";
import type { useVideoDevices } from "../../hooks/useVideoDevices";
import { Button } from "../ui/button";
import type { RecordingSource } from "./hooks/useLaunchWindowActions";
import type { useWebcamPreviewOverlay } from "./hooks/useWebcamPreviewOverlay";
import styles from "./LaunchWindow.module.css";
import { type MoreMenuAction, MorePopover } from "./popovers/MorePopover";
import { MoreButton } from "./RecorderBarButton";
import { CameraPill, CountdownPill, MicrophonePill, SystemAudioPill } from "./RecorderSetupPills";
import { RecordingSourceControl } from "./RecordingSourceControl";
import { getRecordingSourceKind, type RecordingSourceKind } from "./recorderBarLabels";

type LaunchT = ReturnType<typeof useScopedT>;

function toLastScreen(source: RecordingSource | null) {
	return source ? { name: source.name, kind: getRecordingSourceKind(source) } : null;
}

function RecordButton({
	starting,
	countdownActive,
	sourceBusy,
	onClick,
	t,
}: {
	starting: boolean;
	countdownActive: boolean;
	sourceBusy: boolean;
	onClick: () => void;
	t: LaunchT;
}) {
	return (
		<Button
			type="button"
			variant="destructive"
			className={`${styles.electronNoDrag} gap-2 px-4 font-semibold`}
			onClick={onClick}
			disabled={starting || countdownActive || sourceBusy}
			aria-busy={starting}
			aria-label={t("recording.record")}
		>
			{starting && !countdownActive ? (
				<ArrowClockwiseIcon
					className={`${styles.finalizingSpin} size-4`}
					style={{ color: "currentColor" }}
				/>
			) : (
				<span aria-hidden="true" className={styles.recDot} />
			)}
			{t("recording.record")}
		</Button>
	);
}

function BarSeparator() {
	return (
		<Separator
			orientation="vertical"
			className="mx-1 h-6 self-center bg-[var(--launch-separator)]"
		/>
	);
}

/** What to record, as the source control shows it, and the actions that change it. */
export type IdleSourceState = {
	selectedSource: string;
	selectedSourceKind: RecordingSourceKind;
	hasSelectedSource: boolean;
	lastScreenSource: RecordingSource | null;
	sourceBusy: boolean;
	onRecordScreen: () => void;
	onPickOnScreen: () => void;
	onSelectLastArea?: () => void;
};

/** The recorder bar before recording: what to record, the setup pills, Record and More. */
export function IdleRecorderControls({
	recorder,
	micPopoverOpen,
	source,
	microphones,
	cameras,
	webcamPreview,
	showWebcamControls,
	moreActions,
	t,
}: {
	micPopoverOpen: boolean;
	recorder: ReturnType<typeof useScreenRecorder>;
	source: IdleSourceState;
	microphones: ReturnType<typeof useMicrophoneDevices>;
	cameras: ReturnType<typeof useVideoDevices>;
	webcamPreview: ReturnType<typeof useWebcamPreviewOverlay>;
	showWebcamControls: boolean;
	moreActions: MoreMenuAction[][];
	t: LaunchT;
}) {
	const { recording, finalizing } = recorder;
	return (
		<>
			<RecordingSourceControl
				selectedName={source.selectedSource}
				selectedKind={source.selectedSourceKind}
				hasSelectedSource={source.hasSelectedSource}
				lastScreen={toLastScreen(source.lastScreenSource)}
				disabled={source.sourceBusy || recording || finalizing}
				onRecordScreen={source.onRecordScreen}
				onPickOnScreen={source.onPickOnScreen}
				onSelectLastArea={source.onSelectLastArea}
			/>
			<BarSeparator />

			<MicrophonePill
				starting={recorder.starting}
				countdownActive={recorder.countdownActive}
				micPopoverOpen={micPopoverOpen}
				disabled={recording}
				enabled={recorder.microphoneEnabled}
				onEnabledChange={recorder.setMicrophoneEnabled}
				deviceId={recorder.microphoneDeviceId}
				onDeviceIdChange={recorder.setMicrophoneDeviceId}
				microphones={microphones}
				t={t}
			/>

			<SystemAudioPill
				enabled={recorder.systemAudioEnabled}
				onToggle={() => recorder.setSystemAudioEnabled(!recorder.systemAudioEnabled)}
				t={t}
			/>

			<CameraPill
				disabled={recording}
				enabled={recorder.webcamEnabled}
				onEnabledChange={recorder.setWebcamEnabled}
				deviceId={recorder.webcamDeviceId}
				onDeviceIdChange={recorder.setWebcamDeviceId}
				cameras={cameras}
				preview={webcamPreview}
				showWebcamControls={showWebcamControls}
				t={t}
			/>

			<CountdownPill
				countdownDelay={recorder.countdownDelay}
				onSelectDelay={recorder.setCountdownDelay}
				t={t}
			/>

			<BarSeparator />

			<RecordButton
				starting={recorder.starting}
				countdownActive={recorder.countdownActive}
				sourceBusy={source.sourceBusy}
				onClick={
					source.hasSelectedSource ? recorder.toggleRecording : source.onPickOnScreen
				}
				t={t}
			/>

			<MorePopover
				groups={moreActions}
				trigger={
					<MoreButton aria-label={t("recording.more")} title={t("recording.more")} />
				}
			/>
		</>
	);
}
