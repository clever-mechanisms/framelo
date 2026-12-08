import { AnimatePresence, motion } from "motion/react";
import { type PointerEvent, type ReactNode, useEffect, useMemo, useRef } from "react";
import { ArrowClockwiseIcon, GripVertical } from "@/components/ui/icons";
import { useScopedT } from "../../contexts/I18nContext";
import { useMicrophoneDevices } from "../../hooks/useMicrophoneDevices";
import { useScreenRecorder } from "../../hooks/useScreenRecorder";
import { useVideoDevices } from "../../hooks/useVideoDevices";
import { HudInteractionContext } from "./contexts/HudInteractionContext";
import { useHudBarDrag } from "./hooks/useHudBarDrag";
import { useLaunchHudInteractionState } from "./hooks/useLaunchHudInteractionState";
import { useLaunchWindowActions } from "./hooks/useLaunchWindowActions";
import { useLaunchWindowSystemState } from "./hooks/useLaunchWindowSystemState";
import { useRecorderBarDensity } from "./hooks/useRecorderBarDensity";
import { useRecorderGlobalHotkeys } from "./hooks/useRecorderGlobalHotkeys";
import { useRecordingSourceSelection } from "./hooks/useRecordingSourceSelection";
import { useRecordingTimer } from "./hooks/useRecordingTimer";
import { useTrayRecorderCommands } from "./hooks/useTrayRecorderCommands";
import { useUnfinishedRecordings } from "./hooks/useUnfinishedRecordings";
import { useWebcamPreviewOverlay } from "./hooks/useWebcamPreviewOverlay";
import { IdleRecorderControls } from "./IdleRecorderControls";
import styles from "./LaunchWindow.module.css";
import {
	LaunchPopoverCoordinatorProvider,
	useLaunchPopoverCoordinator,
} from "./popovers/LaunchPopoverCoordinator";
import { RecorderBarDensityContext } from "./RecorderBarButton";
import { RecordingControls } from "./RecordingControls";
import { RecordingWebcamPreview } from "./RecordingWebcamPreview";
import type { RecorderBarDensity } from "./recorderBarDensity";
import { buildRecorderMoreActions } from "./recorderMoreActions";

type LaunchT = ReturnType<typeof useScopedT>;
type HudMode = "finalizing" | "recording" | "idle";

function getHudMode(finalizing: boolean, recording: boolean): HudMode {
	if (finalizing) return "finalizing";
	return recording ? "recording" : "idle";
}

// The bar's width morphs at the "slow" step; its content crossfades faster, and the
// outgoing state leaves quicker still, so a switch takes under 300ms in all.
// Reduced motion is honoured by the app-wide MotionConfig (main.tsx).
const HUD_STATE_TRANSITION = {
	duration: 0.24,
	ease: [0.22, 1, 0.36, 1] as const,
};
const HUD_CONTENT_TRANSITION = { duration: 0.18, ease: [0.22, 1, 0.36, 1] as const };
const HUD_CONTENT_EXIT_TRANSITION = { duration: 0.1, ease: "easeOut" as const };

/** Announces the recorder's state to screen readers. */
function HudStatusAnnouncement({
	mode,
	paused,
	t,
}: {
	mode: HudMode;
	paused: boolean;
	t: LaunchT;
}) {
	let message = "";
	if (mode === "finalizing") message = t("recording.preparing", "Preparing recording");
	else if (mode === "recording") {
		message = paused ? t("recording.paused") : t("recording.recordingInProgress");
	}
	return (
		<output className="sr-only" aria-live="polite" aria-atomic="true">
			{message}
		</output>
	);
}

function FinalizingControls({ t }: { t: LaunchT }) {
	return (
		<div className={styles.finalizingState}>
			<ArrowClockwiseIcon className={`${styles.finalizingSpin} size-4 shrink-0`} />
			<div className={styles.finalizingCopy}>
				<span>{t("recording.preparing", "Preparing recording")}</span>
				<small>{t("recording.preparingSubtitle", "Opening the editor in a moment")}</small>
			</div>
		</div>
	);
}

/** The bar's drag handle. */
function HudBarGrip({
	onPointerDown,
	onPointerMove,
	onPointerUp,
}: {
	onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
	onPointerMove: (event: PointerEvent<HTMLDivElement>) => void;
	onPointerUp: (event: PointerEvent<HTMLDivElement>) => void;
}) {
	return (
		<div
			className="flex h-9 items-center pl-1.5 cursor-grab active:cursor-grabbing"
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
		>
			<GripVertical weight="fill" className="size-4.5 text-muted" />
		</div>
	);
}

/** The bar's content for `hudMode`, crossfading when the mode changes. */
function HudBarStateView({
	hudMode,
	animateLayout,
	stateProps,
	barDensity,
	children,
}: {
	hudMode: HudMode;
	animateLayout: boolean;
	stateProps: Record<string, string | undefined>;
	barDensity: RecorderBarDensity;
	children: ReactNode;
}) {
	return (
		<div className={styles.barStateViewport}>
			<AnimatePresence initial={false} mode="wait">
				<motion.div
					key={hudMode}
					layout={animateLayout}
					className={styles.barState}
					{...stateProps}
					// Opacity/transform only: an animated blur
					// filter forces costly offscreen passes.
					initial={{ opacity: 0, y: 6, scale: 0.985 }}
					animate={{ opacity: 1, y: 0, scale: 1 }}
					exit={{
						opacity: 0,
						y: -6,
						scale: 0.985,
						transition: HUD_CONTENT_EXIT_TRANSITION,
					}}
					transition={HUD_CONTENT_TRANSITION}
				>
					<RecorderBarDensityContext.Provider value={barDensity}>
						{children}
					</RecorderBarDensityContext.Provider>
				</motion.div>
			</AnimatePresence>
		</div>
	);
}

/** Keeps the recorder's devices on what the device menus picked. */
function useRecorderDeviceSync(
	selectedDeviceId: string | undefined,
	selectedVideoDeviceId: string | undefined,
	setMicrophoneDeviceId: (deviceId: string | undefined) => void,
	setWebcamDeviceId: (deviceId: string | undefined) => void,
) {
	useEffect(() => {
		if (!selectedDeviceId) {
			return;
		}

		setMicrophoneDeviceId(selectedDeviceId === "default" ? undefined : selectedDeviceId);
	}, [selectedDeviceId, setMicrophoneDeviceId]);

	useEffect(() => {
		if (selectedVideoDeviceId && selectedVideoDeviceId !== "default") {
			setWebcamDeviceId(selectedVideoDeviceId);
		}
	}, [selectedVideoDeviceId, setWebcamDeviceId]);
}

/** Tells main when the floating webcam preview shows, so it can size the HUD window for it. */
function useHudWebcamPreviewVisibility(showRecordingWebcamPreview: boolean) {
	useEffect(() => {
		window.electronAPI.hudOverlaySetWebcamPreviewVisible(showRecordingWebcamPreview);
	}, [showRecordingWebcamPreview]);

	useEffect(() => {
		return () => {
			window.electronAPI.hudOverlaySetWebcamPreviewVisible(false);
		};
	}, []);
}

/** `children` render beside the bar, inside the menu coordinator (e.g. the HUD's toaster). */
export function LaunchWindow({ children }: { children?: ReactNode }) {
	return (
		<LaunchPopoverCoordinatorProvider>
			<LaunchWindowContent />
			{children}
		</LaunchPopoverCoordinatorProvider>
	);
}

function LaunchWindowContent() {
	const t = useScopedT("launch");
	const { openId } = useLaunchPopoverCoordinator();

	const recorder = useScreenRecorder();
	const { recording, paused, finalizing, countdownActive, webcamEnabled } = recorder;

	const { elapsed, formatTime } = useRecordingTimer(recording, paused);
	useUnfinishedRecordings();
	const hudContentRef = useRef<HTMLDivElement>(null);
	const hudBarRef = useRef<HTMLDivElement>(null);
	// Before useHudBarDrag: its resize observer must see the bar after labels are fitted.
	const barDensity = useRecorderBarDensity(hudBarRef, !recording && !finalizing);

	const sourceActions = useLaunchWindowActions();

	const showWebcamControls = webcamEnabled && !recording;
	const microphones = useMicrophoneDevices(
		recorder.microphoneEnabled || openId === "mic",
		recorder.microphoneDeviceId,
	);
	const cameras = useVideoDevices(webcamEnabled || openId === "webcam");

	useLaunchWindowSystemState(recorder.preparePermissions);
	useRecorderDeviceSync(
		microphones.selectedDeviceId,
		cameras.selectedDeviceId,
		recorder.setMicrophoneDeviceId,
		recorder.setWebcamDeviceId,
	);

	const webcamPreview = useWebcamPreviewOverlay({
		webcamEnabled,
		webcamDeviceId: recorder.webcamDeviceId,
		showWebcamControls,
		webcamPopoverOpen: openId === "webcam",
		recordingPreviewActive: recording || countdownActive,
	});
	const { showRecordingWebcamPreview } = webcamPreview;
	useHudWebcamPreviewVisibility(showRecordingWebcamPreview);

	const {
		recordingHudOffset,
		isHudDragging,
		hudWindowFullWorkArea,
		hudBarTransformRef,
		isHudDraggingRef,
		handleHudBarPointerDown,
		handleHudBarPointerMove,
		handleHudBarPointerUp,
	} = useHudBarDrag({
		hudContentRef,
		hudBarRef,
		recordingWebcamPreviewContainerRef: webcamPreview.recordingWebcamPreviewContainerRef,
	});

	const { handleHudMouseEnter, handleHudMouseLeave, beginInteractiveHudAction } =
		useLaunchHudInteractionState({
			openId,
			isHudDraggingRef,
			isWebcamPreviewDraggingRef: webcamPreview.isWebcamPreviewDraggingRef,
			webcamPreviewDragStartRef: webcamPreview.webcamPreviewDragStartRef,
		});
	const hudInteraction = useMemo(
		() => ({ onMouseEnter: handleHudMouseEnter, onMouseLeave: handleHudMouseLeave }),
		[handleHudMouseEnter, handleHudMouseLeave],
	);

	const { sourceBusy, selectLastArea, handlePickOnScreen, handleRecordScreen } =
		useRecordingSourceSelection({
			recording,
			finalizing,
			cancelRecordingStart: recorder.cancelRecordingStart,
			preparePermissions: recorder.preparePermissions,
			beginInteractiveHudAction,
			syncSelectedSource: sourceActions.syncSelectedSource,
			lastScreenSource: sourceActions.lastScreenSource,
			selectedSourceRef: sourceActions.selectedSourceRef,
			t,
		});
	const pickOnScreen = () => void handlePickOnScreen();

	useTrayRecorderCommands(recorder, pickOnScreen);
	useRecorderGlobalHotkeys(recorder, {
		hasSelectedSource: sourceActions.hasSelectedSource,
		sourceBusy,
		pickOnScreen,
	});

	const moreActions = buildRecorderMoreActions(t, sourceActions);

	const hudMode = getHudMode(finalizing, recording);
	const hudControls: Record<HudMode, ReactNode> = {
		finalizing: <FinalizingControls t={t} />,
		recording: (
			<RecordingControls
				paused={paused}
				microphoneEnabled={recorder.microphoneEnabled}
				microphoneDeviceId={recorder.microphoneDeviceId}
				elapsed={elapsed}
				onPauseResume={paused ? recorder.resumeRecording : recorder.pauseRecording}
				onRestart={() => void recorder.restartRecording()}
				onStopRecording={recorder.toggleRecording}
				onCancelRecording={() => void recorder.cancelRecording()}
				formatTime={formatTime}
				moreActions={moreActions.recording}
			/>
		),
		idle: (
			<IdleRecorderControls
				recorder={recorder}
				micPopoverOpen={openId === "mic"}
				source={{
					selectedSource: sourceActions.selectedSource,
					selectedSourceKind: sourceActions.selectedSourceKind,
					hasSelectedSource: sourceActions.hasSelectedSource,
					lastScreenSource: sourceActions.lastScreenSource,
					sourceBusy,
					onRecordScreen: () => void handleRecordScreen(),
					onPickOnScreen: pickOnScreen,
					onSelectLastArea: selectLastArea,
				}}
				microphones={microphones}
				cameras={cameras}
				webcamPreview={webcamPreview}
				showWebcamControls={showWebcamControls}
				moreActions={moreActions.idle}
				t={t}
			/>
		),
	};
	// The idle bar is the labelled "Recording setup" group; its density fits the labels.
	const idleBarStateProps =
		hudMode === "idle"
			? { "data-density": barDensity, role: "group", "aria-label": t("recording.setup") }
			: {};
	const shouldAnimateHudLayout = !recording && !showRecordingWebcamPreview && !isHudDragging;

	return (
		<HudInteractionContext.Provider value={hudInteraction}>
			<HudStatusAnnouncement mode={hudMode} paused={paused} t={t} />
			<div
				className="w-full flex justify-center bg-transparent overflow-visible items-end pb-5 pointer-events-none"
				style={{ height: "100vh" }}
			>
				<div
					ref={hudContentRef}
					className="flex items-center overflow-visible flex-col-reverse pointer-events-none"
				>
					<div className="flex flex-col items-center pointer-events-none p-2">
						<div
							ref={hudBarTransformRef}
							style={{
								transform: `translate3d(${recordingHudOffset.x}px, ${recordingHudOffset.y}px, 0)`,
							}}
						>
							<motion.div
								ref={hudBarRef}
								layout={shouldAnimateHudLayout}
								transition={HUD_STATE_TRANSITION}
								className={`${styles.bar} launch-theme mb-2 pointer-events-auto`}
								onMouseEnter={handleHudMouseEnter}
								onMouseLeave={handleHudMouseLeave}
							>
								<HudBarGrip
									onPointerDown={handleHudBarPointerDown}
									onPointerMove={handleHudBarPointerMove}
									onPointerUp={handleHudBarPointerUp}
								/>

								<HudBarStateView
									hudMode={hudMode}
									animateLayout={shouldAnimateHudLayout}
									stateProps={idleBarStateProps}
									barDensity={barDensity}
								>
									{hudControls[hudMode]}
								</HudBarStateView>
							</motion.div>
						</div>
						{/* Wait for main to grow the window to the work area so the
							preview never flashes inside the compact HUD window. */}
						{showRecordingWebcamPreview && hudWindowFullWorkArea && (
							<RecordingWebcamPreview
								preview={webcamPreview}
								onPointerEnter={handleHudMouseEnter}
								onPointerLeave={handleHudMouseLeave}
								t={t}
							/>
						)}
					</div>
				</div>
			</div>
		</HudInteractionContext.Provider>
	);
}
