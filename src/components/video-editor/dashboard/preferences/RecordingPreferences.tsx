import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ChoiceGroup, ChoiceItem } from "@/components/ui/choice-group";
import {
	PreferenceFolderRow,
	PreferenceGroup,
	PreferencePage,
	PreferenceRow,
} from "@/components/ui/PreferenceLayout";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { useScopedT } from "@/contexts/I18nContext";
import { AFTER_RECORDING_BEHAVIOURS, type AfterRecordingBehaviour } from "@/lib/afterRecording";
import {
	COUNTDOWN_DELAY_OPTIONS,
	loadAfterRecordingBehaviour,
	loadAutoGenerateCaptionsPreference,
	loadFloatingCameraPreviewPreference,
	loadRecordKeystrokesPreference,
	loadRememberLastAreaPreference,
	saveAfterRecordingBehaviour,
	saveAutoGenerateCaptionsPreference,
	saveCountdownDelay,
	saveFloatingCameraPreviewPreference,
	saveRecordKeystrokesPreference,
	saveRememberLastAreaPreference,
	subscribeAutoGenerateCaptionsPreference,
	subscribeCountdownDelay,
	subscribeFloatingCameraPreviewPreference,
} from "@/lib/recordingPreferences";
import {
	loadRecordingFrameRate,
	loadRecordingQuality,
	RECORDING_FRAME_RATE_OPTIONS,
	RECORDING_QUALITY_OPTIONS,
	type RecordingQuality,
	saveRecordingFrameRate,
	saveRecordingQuality,
	supportsHighRefreshRecording,
} from "@/lib/recordingQuality";
import { NewRecordingLookGroup } from "./NewRecordingLookGroup";
import { useRevealLabel } from "./useRevealLabel";

function RememberAreaPreference() {
	const t = useScopedT("settings");
	const [remember, setRemember] = useState(loadRememberLastAreaPreference);
	const label = t("preferences.recording.rememberLastArea", "Remember last area");
	return (
		<PreferenceRow title={label}>
			<Switch
				aria-label={label}
				checked={remember}
				onCheckedChange={(enabled) => {
					if (saveRememberLastAreaPreference(enabled)) setRemember(enabled);
					else
						toast.error(t("preferences.saveFailed", "Could not save this preference."));
				}}
			/>
		</PreferenceRow>
	);
}

/** Recording defaults: where files go, video quality, the countdown, and what the recorder bar shows. */
export function RecordingPreferences() {
	const tSettings = useScopedT("settings");
	const revealLabel = useRevealLabel();
	const [recordings, setRecordings] = useState("");
	const [countdown, setCountdown] = useState<number | null>(null);
	const [hideRecorderBar, setHideRecorderBar] = useState(true);
	const [floatingCamera, setFloatingCamera] = useState(loadFloatingCameraPreviewPreference);
	const [recordKeystrokes, setRecordKeystrokes] = useState(loadRecordKeystrokesPreference);
	const [frameRate, setFrameRate] = useState(loadRecordingFrameRate);
	const [quality, setQuality] = useState(loadRecordingQuality);
	const [afterRecording, setAfterRecording] = useState(loadAfterRecordingBehaviour);
	const [autoGenerateCaptions, setAutoGenerateCaptions] = useState(
		loadAutoGenerateCaptionsPreference,
	);
	const [highRefreshSupported, setHighRefreshSupported] = useState(false);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		let active = true;
		void Promise.all([
			window.electronAPI.getRecordingsDirectory(),
			window.electronAPI.getCountdownDelay(),
			window.electronAPI.getHudOverlayCaptureProtection(),
		])
			.then(([directory, delay, protection]) => {
				if (!active) return;
				if (directory.success) setRecordings(directory.path);
				setCountdown(delay.success ? delay.delay : 3);
				if (protection.success) setHideRecorderBar(protection.enabled);
			})
			.catch((error) => toast.error(String(error)));
		void window.electronAPI
			.getMaxDisplayRefreshRate?.()
			.then((rate) => {
				if (active) setHighRefreshSupported(supportsHighRefreshRecording(rate));
			})
			.catch(() => undefined);
		const stopCountdown = subscribeCountdownDelay((delay) => {
			if (active) setCountdown(delay);
		});
		const stopFloatingCamera = subscribeFloatingCameraPreviewPreference((enabled) => {
			if (active) setFloatingCamera(enabled);
		});
		const stopAutoCaptions = subscribeAutoGenerateCaptionsPreference((enabled) => {
			if (active) setAutoGenerateCaptions(enabled);
		});
		return () => {
			active = false;
			stopCountdown();
			stopFloatingCamera();
			stopAutoCaptions();
		};
	}, []);

	const run = async (action: () => Promise<void>) => {
		setBusy(true);
		try {
			await action();
		} catch (error) {
			toast.error(error instanceof Error ? error.message : String(error));
		} finally {
			setBusy(false);
		}
	};

	const countdownLabel = tSettings(
		"preferences.recording.countdown",
		"Countdown before recording",
	);
	const hideRecorderBarLabel = tSettings(
		"preferences.recording.hideRecorderBar",
		"Hide the recorder bar from recordings",
	);
	const frameRateLabel = tSettings("preferences.recording.frameRate", "Frame rate");
	const qualityLabel = tSettings("preferences.recording.quality", "Quality");
	const qualityNames: Record<RecordingQuality, string> = {
		compatibility: tSettings("preferences.recording.qualityCompatibility", "Smaller files"),
		balanced: tSettings("preferences.recording.qualityBalanced", "Balanced"),
		high: tSettings("preferences.recording.qualityHigh", "High detail"),
	};
	const qualityDescriptions: Record<RecordingQuality, string> = {
		compatibility: tSettings(
			"preferences.recording.qualityCompatibilityDescription",
			"Uses less disk space. Fine text and fast motion keep less detail.",
		),
		balanced: tSettings(
			"preferences.recording.qualityBalancedDescription",
			"Sharp text at a practical file size. Best for most recordings.",
		),
		high: tSettings(
			"preferences.recording.qualityHighDescription",
			"Keeps the most detail for close zooms. Creates larger files.",
		),
	};
	// 120 fps stays listed while it is the saved choice, even with no fast display attached.
	const frameRateOptions = RECORDING_FRAME_RATE_OPTIONS.filter(
		(option) => option !== 120 || highRefreshSupported || frameRate === 120,
	);
	const saveFailed = () =>
		toast.error(tSettings("preferences.saveFailed", "Could not save this preference."));
	const floatingCameraLabel = tSettings(
		"preferences.recording.floatingCamera",
		"Show a floating camera preview while recording",
	);
	const recordKeystrokesLabel = tSettings(
		"preferences.recording.recordKeystrokes",
		"Record keystrokes",
	);
	const afterRecordingLabel = tSettings(
		"preferences.recording.afterRecording",
		"When a recording stops",
	);
	const afterRecordingNames: Record<AfterRecordingBehaviour, string> = {
		openEditor: tSettings("preferences.recording.afterRecordingOpenEditor", "Open the editor"),
		showCard: tSettings("preferences.recording.afterRecordingShowCard", "Show a card"),
	};
	const autoGenerateCaptionsLabel = tSettings(
		"preferences.recording.autoGenerateCaptions",
		"Auto-generate captions",
	);
	const recordKeystrokesDescription = tSettings(
		"preferences.recording.recordKeystrokesDescription",
		"Saves the keys you press, with modifiers and timing, next to each new recording.",
	);

	return (
		<PreferencePage title={tSettings("preferences.sections.recording", "Recording")}>
			<PreferenceGroup
				title={tSettings("preferences.recording.whereRecordingsGo", "Where recordings go")}
			>
				<PreferenceFolderRow
					label={tSettings("preferences.recording.recordingsFolder", "Recordings folder")}
					path={recordings}
					placeholder={tSettings("preferences.folder.loading", "Loading…")}
				>
					<Button
						variant="secondary"
						size="sm"
						disabled={busy || !recordings}
						onClick={() =>
							void run(async () => {
								const result = window.electronAPI.openRecordingsFolder
									? await window.electronAPI.openRecordingsFolder()
									: await window.electronAPI.revealInFolder(recordings);
								if (!result.success)
									throw new Error(
										tSettings(
											"preferences.folder.openFailed",
											"Could not open the folder.",
										),
									);
							})
						}
					>
						{revealLabel}
					</Button>
					<Button
						variant="secondary"
						size="sm"
						disabled={busy}
						onClick={() =>
							void run(async () => {
								const result = await window.electronAPI.chooseRecordingsDirectory();
								if (result.canceled) return;
								if (!result.success || !result.path)
									throw new Error(
										tSettings(
											"preferences.recording.changeFailed",
											"Could not change the recordings folder.",
										),
									);
								setRecordings(result.path);
							})
						}
					>
						{tSettings("preferences.folder.change", "Change…")}
					</Button>
				</PreferenceFolderRow>
			</PreferenceGroup>

			<PreferenceGroup
				title={tSettings("preferences.recording.videoQuality", "Video quality")}
			>
				<PreferenceRow
					title={frameRateLabel}
					description={tSettings(
						"preferences.recording.frameRateDescription",
						"For new recordings. 120 fps needs a display that refreshes at 120 Hz.",
					)}
				>
					<ChoiceGroup
						aria-label={frameRateLabel}
						value={String(frameRate)}
						onValueChange={(value) => {
							const next = RECORDING_FRAME_RATE_OPTIONS.find(
								(option) => String(option) === value,
							);
							if (!next) return;
							if (!saveRecordingFrameRate(next)) {
								saveFailed();
								return;
							}
							setFrameRate(next);
						}}
						variant="segmented"
						// Equal segments, each as wide as the longest label.
						className="inline-grid w-auto auto-cols-fr grid-flow-col"
						size="sm"
					>
						{frameRateOptions.map((option) => (
							<ChoiceItem
								key={option}
								value={String(option)}
								className="min-w-14 whitespace-nowrap"
							>
								{tSettings("preferences.recording.frameRateOption", "{{fps}} fps", {
									fps: option,
								})}
							</ChoiceItem>
						))}
					</ChoiceGroup>
				</PreferenceRow>
				<PreferenceRow title={qualityLabel} description={qualityDescriptions[quality]}>
					<ChoiceGroup
						aria-label={qualityLabel}
						value={quality}
						onValueChange={(value) => {
							const next = RECORDING_QUALITY_OPTIONS.find(
								(option) => option === value,
							);
							if (!next) return;
							if (!saveRecordingQuality(next)) {
								saveFailed();
								return;
							}
							setQuality(next);
						}}
						variant="segmented"
						className="inline-grid w-auto auto-cols-fr grid-flow-col"
						size="sm"
					>
						{RECORDING_QUALITY_OPTIONS.map((option) => (
							<ChoiceItem key={option} value={option} className="whitespace-nowrap">
								{qualityNames[option]}
							</ChoiceItem>
						))}
					</ChoiceGroup>
				</PreferenceRow>
			</PreferenceGroup>

			<NewRecordingLookGroup />

			<PreferenceGroup
				title={tSettings("preferences.recording.whileRecording", "While recording")}
			>
				<PreferenceRow title={countdownLabel}>
					<ChoiceGroup
						aria-label={countdownLabel}
						value={countdown === null ? undefined : String(countdown)}
						onValueChange={(value) => {
							const delay = Number(value);
							const previous = countdown;
							setCountdown(delay);
							void saveCountdownDelay(delay).then((saved) => {
								if (saved) return;
								setCountdown(previous);
								toast.error(
									tSettings(
										"preferences.saveFailed",
										"Could not save this preference.",
									),
								);
							});
						}}
						variant="segmented"
						size="sm"
					>
						{COUNTDOWN_DELAY_OPTIONS.map((delay) => (
							<ChoiceItem key={delay} value={String(delay)} className="min-w-11">
								{delay === 0
									? tSettings("preferences.recording.countdownOff", "Off")
									: tSettings(
											"preferences.recording.countdownSeconds",
											"{{seconds}}s",
											{
												seconds: delay,
											},
										)}
							</ChoiceItem>
						))}
					</ChoiceGroup>
				</PreferenceRow>
				<RememberAreaPreference />
				<PreferenceRow
					title={hideRecorderBarLabel}
					description={tSettings(
						"preferences.recording.hideRecorderBarDescription",
						"Applies only while recording. The idle recorder bar still shows up in screenshots.",
					)}
				>
					<Switch
						aria-label={hideRecorderBarLabel}
						checked={hideRecorderBar}
						disabled={busy}
						onCheckedChange={(enabled) =>
							void run(async () => {
								const result =
									await window.electronAPI.setHudOverlayCaptureProtection(
										enabled,
									);
								if (!result.success)
									throw new Error(
										tSettings(
											"preferences.saveFailed",
											"Could not save this preference.",
										),
									);
								setHideRecorderBar(result.enabled);
							})
						}
					/>
				</PreferenceRow>
				<PreferenceRow
					title={floatingCameraLabel}
					description={tSettings(
						"preferences.recording.floatingCameraDescription",
						"Only when the camera is on. You can still hide it from the recorder bar's camera menu.",
					)}
				>
					<Switch
						aria-label={floatingCameraLabel}
						checked={floatingCamera}
						onCheckedChange={(enabled) => {
							setFloatingCamera(enabled);
							saveFloatingCameraPreviewPreference(enabled);
						}}
					/>
				</PreferenceRow>
				<PreferenceRow
					title={recordKeystrokesLabel}
					description={`${recordKeystrokesDescription} ${tSettings(
						"preferences.recording.recordKeystrokesMacNote",
						"Keys typed into password fields are skipped. macOS may ask for Input Monitoring access.",
					)}`}
				>
					<Switch
						aria-label={recordKeystrokesLabel}
						checked={recordKeystrokes}
						onCheckedChange={(enabled) => {
							if (saveRecordKeystrokesPreference(enabled)) {
								setRecordKeystrokes(enabled);
								return;
							}
							toast.error(
								tSettings(
									"preferences.saveFailed",
									"Could not save this preference.",
								),
							);
						}}
					/>
				</PreferenceRow>
			</PreferenceGroup>

			<PreferenceGroup
				title={tSettings("preferences.recording.afterRecordingGroup", "After recording")}
			>
				<PreferenceRow
					title={afterRecordingLabel}
					description={tSettings(
						"preferences.recording.afterRecordingDescription",
						"The card lets you edit, open, copy, reveal or delete the recording without opening the editor.",
					)}
				>
					<ChoiceGroup
						aria-label={afterRecordingLabel}
						value={afterRecording}
						onValueChange={(value) => {
							const next = AFTER_RECORDING_BEHAVIOURS.find(
								(option) => option === value,
							);
							if (!next) return;
							if (!saveAfterRecordingBehaviour(next)) {
								saveFailed();
								return;
							}
							setAfterRecording(next);
						}}
						variant="segmented"
						className="inline-grid w-auto auto-cols-fr grid-flow-col"
						size="sm"
					>
						{AFTER_RECORDING_BEHAVIOURS.map((option) => (
							<ChoiceItem key={option} value={option} className="whitespace-nowrap">
								{afterRecordingNames[option]}
							</ChoiceItem>
						))}
					</ChoiceGroup>
				</PreferenceRow>
				<PreferenceRow
					title={autoGenerateCaptionsLabel}
					description={tSettings(
						"preferences.recording.autoGenerateCaptionsDescription",
						"Runs locally when a new recording opens in the editor if a speech model is already installed.",
					)}
				>
					<Switch
						aria-label={autoGenerateCaptionsLabel}
						checked={autoGenerateCaptions}
						onCheckedChange={(enabled) => {
							if (saveAutoGenerateCaptionsPreference(enabled)) {
								setAutoGenerateCaptions(enabled);
								return;
							}
							saveFailed();
						}}
					/>
				</PreferenceRow>
			</PreferenceGroup>
		</PreferencePage>
	);
}
