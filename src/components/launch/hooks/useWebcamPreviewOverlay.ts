import { useCallback, useEffect, useRef, useState } from "react";
import {
	loadFloatingCameraPreviewPreference,
	subscribeFloatingCameraPreviewPreference,
} from "@/lib/recordingPreferences";
import {
	DEFAULT_WEBCAM_PREVIEW_APPEARANCE,
	DEFAULT_WEBCAM_PREVIEW_SIZE,
	getWebcamPreviewDisplaySize,
	parseWebcamPreviewAppearance,
	parseWebcamPreviewSize,
	resizeWebcamPreviewToPreset,
	saveWebcamPreviewPreference,
	shouldShowRecordingWebcamPreview,
	shouldStreamHudWebcamPreview,
	WEBCAM_PREVIEW_APPEARANCE_STORAGE_KEY,
	WEBCAM_PREVIEW_SIZE_STORAGE_KEY,
	type WebcamPreviewAppearance,
	type WebcamPreviewSize,
	type WebcamPreviewSizePreset,
} from "../floatingWebcamPreview";
import { useWebcamPreviewDrag } from "./useWebcamPreviewDrag";
import { useWebcamPreviewResize } from "./useWebcamPreviewResize";
import { useWebcamPreviewStream } from "./useWebcamPreviewStream";

function loadWebcamPreviewSize() {
	try {
		return parseWebcamPreviewSize(localStorage.getItem(WEBCAM_PREVIEW_SIZE_STORAGE_KEY));
	} catch {
		return DEFAULT_WEBCAM_PREVIEW_SIZE;
	}
}

function loadWebcamPreviewAppearance() {
	try {
		return parseWebcamPreviewAppearance(
			localStorage.getItem(WEBCAM_PREVIEW_APPEARANCE_STORAGE_KEY),
		);
	} catch {
		return DEFAULT_WEBCAM_PREVIEW_APPEARANCE;
	}
}

/** Whether the editor is open and whether the HUD window is shown; both gate the preview stream. */
function useHudPreviewVisibility() {
	const [editorMode, setEditorMode] = useState(true);
	useEffect(() => {
		let active = true;
		let receivedEvent = false;
		const unsubscribe = window.electronAPI.onEditorModeChanged((inEditor) => {
			receivedEvent = true;
			if (active) setEditorMode(inEditor);
		});
		void window.electronAPI
			.getEditorMode()
			.then((inEditor) => {
				if (active && !receivedEvent) setEditorMode(inEditor);
			})
			.catch(() => {
				/* Keep the camera off if editor mode is unknown. */
			});
		return () => {
			active = false;
			unsubscribe();
		};
	}, []);
	const [hudWindowVisible, setHudWindowVisible] = useState(true);
	useEffect(() => {
		return window.electronAPI.onHudOverlayVisibilityChanged(setHudWindowVisible);
	}, []);
	return { editorMode, hudWindowVisible };
}

export function useWebcamPreviewOverlay({
	webcamEnabled,
	webcamDeviceId,
	showWebcamControls,
	webcamPopoverOpen,
	recordingPreviewActive,
}: {
	webcamEnabled: boolean;
	webcamDeviceId?: string;
	showWebcamControls: boolean;
	webcamPopoverOpen: boolean;
	/** Recording or counting down: the only time the floating preview is shown. */
	recordingPreviewActive: boolean;
}) {
	const { editorMode, hudWindowVisible } = useHudPreviewVisibility();
	// Starts from the Preferences default; the camera menu can still hide it for this recording.
	const [showFloatingWebcamPreview, setShowFloatingWebcamPreview] = useState(
		loadFloatingCameraPreviewPreference,
	);
	useEffect(() => subscribeFloatingCameraPreviewPreference(setShowFloatingWebcamPreview), []);
	const [webcamPreviewSize, setWebcamPreviewSize] = useState(loadWebcamPreviewSize);
	const [webcamPreviewAppearance, setWebcamPreviewAppearance] = useState(
		loadWebcamPreviewAppearance,
	);
	const webcamPreviewDisplaySize = getWebcamPreviewDisplaySize(
		webcamPreviewSize,
		webcamPreviewAppearance.shape,
	);
	const recordingWebcamPreviewContainerRef = useRef<HTMLDivElement | null>(null);
	const {
		webcamPreviewOffset,
		setWebcamPreviewOffset,
		webcamPreviewOffsetRef,
		isWebcamPreviewDraggingRef,
		webcamPreviewDragStartRef,
		handleWebcamPreviewPointerDown,
		handleWebcamPreviewPointerMove,
		handleWebcamPreviewPointerUp,
	} = useWebcamPreviewDrag({
		webcamEnabled,
		containerRef: recordingWebcamPreviewContainerRef,
		setShowFloatingWebcamPreview,
	});
	const {
		handleWebcamPreviewResizePointerDown,
		handleWebcamPreviewResizePointerMove,
		handleWebcamPreviewResizePointerUp,
	} = useWebcamPreviewResize({
		containerRef: recordingWebcamPreviewContainerRef,
		webcamPreviewOffsetRef,
		setWebcamPreviewOffset,
		isWebcamPreviewDraggingRef,
		webcamPreviewSize,
		shape: webcamPreviewAppearance.shape,
		setWebcamPreviewSize,
	});
	const showRecordingWebcamPreview = shouldShowRecordingWebcamPreview({
		webcamEnabled,
		floatingPreviewRequested: showFloatingWebcamPreview,
		recordingPreviewActive,
	});
	const shouldStreamWebcamPreview = shouldStreamHudWebcamPreview({
		editorMode,
		hudWindowVisible,
		webcamEnabled,
		showRecordingWebcamPreview,
		webcamSettingsPreviewOpen: showWebcamControls && webcamPopoverOpen,
	});

	const applyWebcamPreviewSizePreset = useCallback((preset: WebcamPreviewSizePreset) => {
		const nextSize: WebcamPreviewSize = resizeWebcamPreviewToPreset(
			preset,
			recordingWebcamPreviewContainerRef.current?.getBoundingClientRect(),
		);
		setWebcamPreviewSize(nextSize);
		saveWebcamPreviewPreference(WEBCAM_PREVIEW_SIZE_STORAGE_KEY, nextSize);
	}, []);

	const updateWebcamPreviewAppearance = useCallback(
		(patch: Partial<WebcamPreviewAppearance>) => {
			const next = { ...webcamPreviewAppearance, ...patch };
			setWebcamPreviewAppearance(next);
			saveWebcamPreviewPreference(WEBCAM_PREVIEW_APPEARANCE_STORAGE_KEY, next);
		},
		[webcamPreviewAppearance],
	);

	const { setWebcamPreviewNode, setRecordingWebcamPreviewNode } = useWebcamPreviewStream(
		shouldStreamWebcamPreview,
		webcamDeviceId,
	);

	return {
		showFloatingWebcamPreview,
		setShowFloatingWebcamPreview,
		webcamPreviewOffset,
		webcamPreviewSize: webcamPreviewDisplaySize,
		webcamPreviewAppearance,
		updateWebcamPreviewAppearance,
		applyWebcamPreviewSizePreset,
		recordingWebcamPreviewContainerRef,
		isWebcamPreviewDraggingRef,
		webcamPreviewDragStartRef,
		handleWebcamPreviewPointerDown,
		handleWebcamPreviewPointerMove,
		handleWebcamPreviewPointerUp,
		handleWebcamPreviewResizePointerDown,
		handleWebcamPreviewResizePointerMove,
		handleWebcamPreviewResizePointerUp,
		setWebcamPreviewNode,
		setRecordingWebcamPreviewNode,
		showRecordingWebcamPreview,
	};
}
