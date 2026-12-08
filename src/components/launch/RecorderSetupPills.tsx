import { type ReactNode, useEffect, useState } from "react";
import {
	MicrophoneIcon,
	MicrophoneSlashIcon,
	SpeakerHighIcon,
	SpeakerXIcon,
	TimerIcon,
	VideoCameraIcon,
	VideoCameraSlashIcon,
} from "@/components/ui/icons";
import type { useScopedT } from "../../contexts/I18nContext";
import type { useMicrophoneDevices } from "../../hooks/useMicrophoneDevices";
import type { useVideoDevices } from "../../hooks/useVideoDevices";
import type { useWebcamPreviewOverlay } from "./hooks/useWebcamPreviewOverlay";
import { MicWaveform } from "./MicWaveform";
import { CountdownPopover } from "./popovers/CountdownPopover";
import type { DeviceOption } from "./popovers/launchPopoverTypes";
import { MicPopover } from "./popovers/MicPopover";
import { WebcamPopover } from "./popovers/WebcamPopover";
import { RecorderPill } from "./RecorderBarButton";
import type { RecorderBarLabelKind } from "./recorderBarDensity";
import {
	type DeviceKind,
	findDevice,
	getPillDeviceLabel,
	getShortDeviceLabel,
} from "./recorderBarLabels";

type LaunchT = ReturnType<typeof useScopedT>;

type DevicePill = {
	label: string;
	labelKind: RecorderBarLabelKind;
	title: string;
	ariaLabel: string;
	icon: ReactNode;
};

const DEVICE_PILL_ICONS: Record<DeviceKind, { on: ReactNode; off: ReactNode }> = {
	microphone: { on: <MicrophoneIcon weight="fill" />, off: <MicrophoneSlashIcon /> },
	camera: { on: <VideoCameraIcon weight="fill" />, off: <VideoCameraSlashIcon /> },
};

/** A microphone or camera pill's content: the device when it's on, otherwise its state. */
function describeDevicePill(
	kind: DeviceKind,
	enabled: boolean,
	device: DeviceOption | undefined,
	copy: { device: string; off: string; offState: string },
): DevicePill {
	const name = device ? getShortDeviceLabel(device.label) : copy.device;
	let label = copy.off;
	if (enabled) label = device ? getPillDeviceLabel(device.label, kind) : name;
	return {
		label,
		labelKind: enabled && device ? "device" : "status",
		title: device?.label ?? label,
		ariaLabel: `${copy.device}: ${enabled ? name : copy.offState}`,
		icon: enabled ? DEVICE_PILL_ICONS[kind].on : DEVICE_PILL_ICONS[kind].off,
	};
}

/** The pill that opens a device menu. A plain element: the popover trigger wraps it directly. */
function devicePillTrigger(pill: DevicePill, enabled: boolean) {
	return (
		<RecorderPill
			menu
			labelKind={pill.labelKind}
			active={enabled}
			title={pill.title}
			aria-label={pill.ariaLabel}
			icon={pill.icon}
			label={pill.label}
		/>
	);
}

export function MicrophonePill({
	starting,
	countdownActive,
	micPopoverOpen,
	disabled,
	enabled,
	onEnabledChange,
	deviceId,
	onDeviceIdChange,
	microphones,
	t,
}: {
	starting: boolean;
	countdownActive: boolean;
	micPopoverOpen: boolean;
	disabled: boolean;
	enabled: boolean;
	onEnabledChange: (enabled: boolean) => void;
	deviceId: string | undefined;
	onDeviceIdChange: (deviceId: string | undefined) => void;
	microphones: ReturnType<typeof useMicrophoneDevices>;
	t: LaunchT;
}) {
	const [visible, setVisible] = useState(
		() => typeof document === "undefined" || !document.hidden,
	);
	useEffect(() => window.electronAPI.onHudOverlayVisibilityChanged(setVisible), []);
	const { devices, selectedDeviceId, setSelectedDeviceId } = microphones;
	const pill = describeDevicePill(
		"microphone",
		enabled,
		findDevice(devices, deviceId, selectedDeviceId),
		{
			device: t("recording.microphone"),
			off: t("recording.micOff"),
			offState: t("recording.off"),
		},
	);
	if (enabled)
		pill.icon = (
			<span className="flex items-center gap-1">
				{pill.icon}
				<MicWaveform
					deviceId={deviceId}
					live={visible && !disabled && !starting && !countdownActive && !micPopoverOpen}
				/>
			</span>
		);
	return (
		<MicPopover
			disabled={disabled}
			microphoneEnabled={enabled}
			onDisableMicrophone={() => onEnabledChange(false)}
			devices={devices}
			microphoneDeviceId={deviceId}
			selectedDeviceId={selectedDeviceId}
			onSelectDevice={(id) => {
				onEnabledChange(true);
				setSelectedDeviceId(id);
				onDeviceIdChange(id === "default" ? undefined : id);
			}}
			trigger={devicePillTrigger(pill, enabled)}
		/>
	);
}

export function SystemAudioPill({
	enabled,
	onToggle,
	t,
}: {
	enabled: boolean;
	onToggle: () => void;
	t: LaunchT;
}) {
	return (
		<RecorderPill
			labelKind="toggle"
			active={enabled}
			aria-pressed={enabled}
			aria-label={t("recording.systemAudio")}
			title={enabled ? t("recording.disableSystemAudio") : t("recording.enableSystemAudio")}
			onClick={onToggle}
			icon={enabled ? <SpeakerHighIcon weight="fill" /> : <SpeakerXIcon />}
			label={t("recording.systemAudio")}
		/>
	);
}

type WebcamPreviewSettings = Pick<
	ReturnType<typeof useWebcamPreviewOverlay>,
	| "showFloatingWebcamPreview"
	| "setShowFloatingWebcamPreview"
	| "webcamPreviewAppearance"
	| "updateWebcamPreviewAppearance"
	| "webcamPreviewSize"
	| "applyWebcamPreviewSizePreset"
	| "setWebcamPreviewNode"
>;

export function CameraPill({
	disabled,
	enabled,
	onEnabledChange,
	deviceId,
	onDeviceIdChange,
	cameras,
	preview,
	showWebcamControls,
	t,
}: {
	disabled: boolean;
	enabled: boolean;
	onEnabledChange: (enabled: boolean) => void;
	deviceId: string | undefined;
	onDeviceIdChange: (deviceId: string | undefined) => void;
	cameras: ReturnType<typeof useVideoDevices>;
	preview: WebcamPreviewSettings;
	showWebcamControls: boolean;
	t: LaunchT;
}) {
	const { devices, selectedDeviceId, setSelectedDeviceId } = cameras;
	const pill = describeDevicePill(
		"camera",
		enabled,
		findDevice(devices, deviceId, selectedDeviceId),
		{
			device: t("recording.camera"),
			off: t("recording.cameraOff"),
			offState: t("recording.off"),
		},
	);
	return (
		<WebcamPopover
			disabled={disabled}
			webcamEnabled={enabled}
			onDisableWebcam={() => onEnabledChange(false)}
			showFloatingWebcamPreview={preview.showFloatingWebcamPreview}
			onToggleFloatingPreview={() =>
				preview.setShowFloatingWebcamPreview((current) => !current)
			}
			previewAppearance={preview.webcamPreviewAppearance}
			onPreviewAppearanceChange={preview.updateWebcamPreviewAppearance}
			previewSize={preview.webcamPreviewSize}
			onSelectPreviewSizePreset={preview.applyWebcamPreviewSizePreset}
			showWebcamControls={showWebcamControls}
			setWebcamPreviewNode={preview.setWebcamPreviewNode}
			videoDevices={devices}
			webcamDeviceId={deviceId}
			selectedVideoDeviceId={selectedDeviceId}
			onSelectVideoDevice={(id) => {
				onEnabledChange(true);
				setSelectedDeviceId(id);
				onDeviceIdChange(id);
			}}
			trigger={devicePillTrigger(pill, enabled)}
		/>
	);
}

function getCountdownLabel(countdownDelay: number, t: LaunchT): string {
	if (countdownDelay === 0) return t("recording.countdownOff");
	return t("recording.countdownSeconds", `${countdownDelay}s`, { seconds: countdownDelay });
}

export function CountdownPill({
	countdownDelay,
	onSelectDelay,
	t,
}: {
	countdownDelay: number;
	onSelectDelay: (delay: number) => void;
	t: LaunchT;
}) {
	// "Off" matches the countdown menu and Preferences > Recording.
	const countdownLabel = getCountdownLabel(countdownDelay, t);
	return (
		<CountdownPopover
			countdownDelay={countdownDelay}
			onSelectDelay={onSelectDelay}
			trigger={
				<RecorderPill
					labelKind="value"
					active={countdownDelay > 0}
					title={t("recording.countdownDelay")}
					aria-label={`${t("recording.countdownDelay")}: ${countdownLabel}`}
					icon={<TimerIcon weight={countdownDelay > 0 ? "fill" : "regular"} />}
					label={countdownLabel}
				/>
			}
		/>
	);
}
