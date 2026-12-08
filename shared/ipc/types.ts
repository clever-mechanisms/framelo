/**
 * Payloads that cross the main/renderer boundary. Declared once here and used by the
 * preload, the main process and the renderer. Pure types only: no imports from
 * `electron` or from renderer UI code.
 */

// ── Capture targets ───────────────────────────────────────────────────────────

/** A rectangle in global display points (top-left origin). */
export type CaptureArea = {
	x: number;
	y: number;
	width: number;
	height: number;
};

/** A window the capture picker can highlight, framed in global display points. */
export type CapturePickerWindow = CaptureArea & {
	/** The window's source id, `window:<windowId>:0`. */
	id: string;
	appName: string;
	title: string;
	display_id?: string;
};

/**
 * What the capture picker reports when the user confirms: an area they drew, a
 * window they clicked, or a whole screen. `record` starts recording right away.
 */
export type CapturePick =
	| (CaptureArea & { kind: "area"; displayId: number; record: boolean })
	| { kind: "window"; windowId: string; displayId: number; record: boolean }
	| { kind: "screen"; displayId: number; record: boolean };

export type ProcessedDesktopSource = {
	id: string;
	name: string;
	display_id: string;
	thumbnail: string | null;
	appIcon: string | null;
	originalName?: string;
	sourceType?: "screen" | "window" | "area";
	appName?: string;
	windowTitle?: string;
	/** For area sources, the recorded part of the display. */
	area?: CaptureArea;
};

/**
 * The source main holds as the capture target. Sources the capture picker builds carry no
 * thumbnail or icon, and renderer-supplied ones may carry extra fields.
 */
export type SelectedSource = {
	id?: string;
	name: string;
	display_id?: string;
	sourceType?: "screen" | "window" | "area";
	appName?: string;
	windowTitle?: string;
	/** For area sources, the recorded part of the display. */
	area?: CaptureArea;
	[key: string]: unknown;
};

// ── Recording ─────────────────────────────────────────────────────────────────

export type NativeMacRecordingOptions = {
	capturesSystemAudio?: boolean;
	capturesMicrophone?: boolean;
	microphoneDeviceId?: string;
	microphoneLabel?: string;
	/** Record the webcam in the capture helper instead of the renderer (macOS). */
	captureWebcam?: boolean;
	webcamDeviceId?: string;
	webcamLabel?: string;
	/** Load the countdown window while the capture helper boots (warm start with a countdown). */
	prepareCountdown?: boolean;
};

export type NativeCaptureDiagnostics = {
	backend: "mac-screencapturekit" | "browser-store" | "ffmpeg";
	phase: "availability" | "start" | "stop";
	timestamp: string;
	sourceId?: string | null;
	sourceType?: "screen" | "window" | "area" | "unknown";
	displayId?: number | null;
	helperPath?: string | null;
	outputPath?: string | null;
	systemAudioPath?: string | null;
	microphonePath?: string | null;
	osRelease?: string;
	supported?: boolean;
	helperExists?: boolean;
	fileSizeBytes?: number | null;
	processOutput?: string;
	error?: string;
};

export type RecordingSessionData = {
	videoPath: string;
	webcamPath?: string | null;
	timeOffsetMs?: number;
	hideOverlayCursorByDefault?: boolean;
};

/**
 * How the editor presents a recording session: the cursor overlay hidden until the user picks,
 * and the notice that native capture was unavailable for it.
 */
export type SessionPresentation = Pick<RecordingSessionData, "hideOverlayCursorByDefault"> & {
	nativeCaptureUnavailable?: boolean;
};

/** Timing details the renderer records with a browser microphone sidecar. */
export type MicrophoneSidecarOptions = {
	startDelayMs?: number;
	browserMicrophoneProfile?: string;
	requestedBrowserMicrophoneProfile?: string | null;
	requestedConstraints?: unknown;
	mediaTrackSettings?: Record<string, boolean | number | string>;
	audioInputDevices?: Array<{
		deviceId: string;
		groupId?: string;
		label: string;
	}>;
	mediaRecorder?: {
		mimeType?: string;
		audioBitsPerSecond?: number;
		timesliceMs?: number;
	};
	chunkEvents?: Array<{
		index: number;
		size: number;
		elapsedMs: number;
		deltaMs: number | null;
		recordedElapsedMs?: number;
		recordedDeltaMs?: number | null;
	}>;
	pauseIntervals?: Array<{
		startElapsedMs: number;
		endElapsedMs?: number;
		durationMs?: number;
	}>;
};

export type RecordingPreferences = {
	microphoneEnabled?: boolean;
	microphoneDeviceId?: string;
	systemAudioEnabled?: boolean;
	webcamEnabled?: boolean;
	webcamDeviceId?: string;
};

// ── Cursor telemetry ──────────────────────────────────────────────────────────

export type CursorVisualType =
	| "arrow"
	| "text"
	| "pointer"
	| "crosshair"
	| "open-hand"
	| "closed-hand"
	| "resize-ew"
	| "resize-ns"
	| "not-allowed";

export type CursorInteractionType =
	| "move"
	| "click"
	| "double-click"
	| "right-click"
	| "middle-click"
	| "mouseup";

export type NormalizedTelemetryRect = {
	x: number;
	y: number;
	width: number;
	height: number;
};

export interface AXSemanticTarget {
	role: string;
	subrole?: string;
	bounds?: NormalizedTelemetryRect;
	containerRole?: string;
	containerBounds?: NormalizedTelemetryRect;
	caretBounds?: NormalizedTelemetryRect;
	isNoise?: boolean;
	pid?: number;
}

export interface DirtyRectEnvelope {
	timeMs: number;
	rects: NormalizedTelemetryRect[];
	totalCoverage: number;
	isFullScreenTransition?: boolean;
}

export interface ScrollTelemetryEvent {
	timeMs: number;
	deltaX: number;
	deltaY: number;
	velocity?: number;
}

export interface AppSwitchTelemetryEvent {
	timeMs: number;
	appName: string;
	bundleId?: string;
	windowTitle?: string;
}

export interface CursorTelemetryPoint {
	timeMs: number;
	cx: number;
	cy: number;
	pressure?: number;
	interactionType?: CursorInteractionType;
	cursorType?: CursorVisualType;
	inBounds?: boolean;
	semanticTarget?: AXSemanticTarget;
}

// ── Projects ──────────────────────────────────────────────────────────────────

export type ProjectLibraryEntry = {
	path: string;
	name: string;
	createdAt?: number;
	updatedAt: number;
	thumbnailPath: string | null;
	isCurrent: boolean;
	isInProjectsDirectory: boolean;
};

export type ProjectFileResult = {
	success: boolean;
	path?: string;
	project?: unknown;
	message?: string;
	canceled?: boolean;
	error?: string;
};

export type ProjectSaveResult = {
	success: boolean;
	path?: string;
	projectId?: string;
	message?: string;
	canceled?: boolean;
	error?: string;
};

// ── Captions ──────────────────────────────────────────────────────────────────

export type CaptionWordPayload = {
	text: string;
	startMs: number;
	endMs: number;
	leadingSpace?: boolean;
};

export type CaptionCuePayload = {
	id: string;
	startMs: number;
	endMs: number;
	text: string;
	words?: CaptionWordPayload[];
	/** Whisper's language for the cue's audio (e.g. "de"). */
	language?: string;
};

export type CaptionSidecarFormat = "srt" | "vtt" | "both";

export type CaptionSidecarPayload = {
	format: CaptionSidecarFormat;
	cues: Array<{
		startMs: number;
		endMs: number;
		text: string;
	}>;
};

export type WhisperModelId = "small-q5_1" | "large-v3-turbo-q5_0" | "large-v3-turbo-q8_0";

export type WhisperModelTier = "fast" | "recommended" | "best";

export type WhisperModelDeleteTarget = WhisperModelId | "legacy-small";

export type WhisperModelStatusEntry = {
	id: WhisperModelId;
	tier: WhisperModelTier;
	fileName: string;
	sizeBytes: number;
	exists: boolean;
	path: string;
	recommended?: boolean;
};

export type WhisperModelsStatusResult = {
	success: boolean;
	exists: boolean;
	path?: string | null;
	defaultModelId?: WhisperModelId;
	models?: WhisperModelStatusEntry[];
	legacySmallModel?: {
		exists: boolean;
		path: string;
	} | null;
	error?: string;
};

export type WhisperSmallModelDownloadState = {
	status: "idle" | "downloading" | "downloaded" | "error";
	progress: number;
	path?: string | null;
	error?: string;
	modelId?: WhisperModelId;
};

// ── Export ────────────────────────────────────────────────────────────────────

export interface NativeVideoMetadataProbe {
	width: number;
	height: number;
	duration: number;
	mediaStartTime?: number;
	streamStartTime?: number;
	streamDuration?: number;
	frameRate: number;
	codec: string;
	hasAudio: boolean;
	audioCodec?: string;
	audioSampleRate?: number;
}

export interface ExportHardwareInfo {
	platform: NodeJS.Platform;
	release: string;
	arch: string;
	cpuModel: string | null;
	logicalProcessors: number;
	totalMemoryGb: number;
	machineModel: string | null;
	gpus: Array<{
		name: string;
		vendor: string | null;
		active: boolean | null;
	}>;
	gpuFeatures: {
		videoDecode: string | null;
		videoEncode: string | null;
		webgl: string | null;
		webgpu: string | null;
	};
}

export type NativeExportEncodingMode = "fast" | "balanced" | "quality";

type NativeVideoExportAudioMode = "none" | "copy-source" | "trim-source" | "edited-track";
type NativeVideoExportEditedTrackStrategy = "filtergraph-fast-path" | "offline-render-fallback";

/**
 * `rawvideo`: RGBA frames that ffmpeg encodes. `h264-stream` / `hevc-stream`: Annex B
 * elementary streams already encoded by the renderer's VideoEncoder, stream-copied to MP4.
 */
export type NativeVideoExportInputMode = "rawvideo" | "h264-stream" | "hevc-stream";

export interface NativeVideoExportStartOptions {
	width: number;
	height: number;
	frameRate: number;
	bitrate: number;
	encodingMode: NativeExportEncodingMode;
	inputMode?: NativeVideoExportInputMode;
}

export interface NativeVideoExportAudioSegment {
	startMs: number;
	endMs: number;
}

export interface NativeVideoExportEditedTrackSegment extends NativeVideoExportAudioSegment {
	speed: number;
}

/** How the export's audio is built; `native-video-export-prepare-mux-audio` takes these alone. */
export interface NativeVideoExportMuxAudioOptions {
	audioMode?: NativeVideoExportAudioMode;
	audioSourcePath?: string | null;
	audioSourceCodec?: string | null;
	audioSourceSampleRate?: number;
	outputDurationSec?: number;
	trimSegments?: NativeVideoExportAudioSegment[];
	editedTrackStrategy?: NativeVideoExportEditedTrackStrategy;
	editedTrackSegments?: NativeVideoExportEditedTrackSegment[];
}

export interface NativeVideoExportFinishOptions extends NativeVideoExportMuxAudioOptions {
	editedAudioData?: ArrayBuffer;
	editedAudioMimeType?: string | null;
	/** Mux the AAC prepared by native-video-export-prepare-audio for this session. */
	usePreparedAudio?: boolean;
}

export interface NativeVideoAudioMuxMetrics {
	tempVideoWriteMs?: number;
	tempEditedAudioWriteMs?: number;
	audioCodecProbeMs?: number;
	preparedAudioEncodeMs?: number;
	ffmpegExecMs?: number;
	muxedVideoReadMs?: number;
	tempVideoBytes?: number;
	tempEditedAudioBytes?: number;
	muxedVideoBytes?: number;
}

export type NativeVideoExportWriteResult = { success: boolean; error?: string };

// ── HUD and windows ───────────────────────────────────────────────────────────

export interface HudOverlayBarLayoutState {
	/** CSS offset for the HUD bar inside the HUD window. */
	x: number;
	y: number;
	epoch: number;
	/** True while the HUD window covers the display work area. */
	fullWorkArea: boolean;
}

export type HudOverlayDragDetails = {
	barRect: { left: number; top: number; right: number; bottom: number };
	barOffset: { x: number; y: number };
};

// ── Updates ───────────────────────────────────────────────────────────────────

type UpdateToastPhase = "available" | "downloading" | "ready" | "error";

export interface UpdateToastPayload {
	version: string;
	detail: string;
	phase: UpdateToastPhase;
	delayMs: number;
	isPreview?: boolean;
	isExperimental?: boolean;
	progressPercent?: number;
	transferredBytes?: number;
	totalBytes?: number;
	remainingBytes?: number;
	bytesPerSecond?: number;
	primaryAction?: "install-and-restart" | "retry-check";
}
