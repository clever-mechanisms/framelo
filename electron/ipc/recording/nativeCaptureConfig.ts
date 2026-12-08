import path from "node:path";
import { app } from "electron";
import { getHudCaptureExcludedProcessIds } from "../../../src/lib/hudCaptureProtection";
import { readAppSetting } from "../../appSettingsStore";
import { getHudOverlayCaptureProtectionEnabled } from "../../hudOverlayCaptureProtection";
import { ALLOW_FRAMELO_WINDOW_CAPTURE } from "../../ipcCore/constants";
import type { NativeMacRecordingOptions, SelectedSource, WindowBounds } from "../../ipcCore/types";
import { getScreen, parseWindowId } from "../../ipcCore/utils";
import { getSourceArea } from "../sourceArea";
import { resolveNativeCaptureQuality } from "./captureQuality";
import type { NativeCaptureOutputs } from "./nativeCaptureTypes";

function normalizeDesktopSourceName(value: string) {
	return value.trim().replaceAll(/\s+/g, " ").toLowerCase();
}

export function isOwnAppWindowSource(source: SelectedSource) {
	const appName = normalizeDesktopSourceName(String(source?.appName ?? ""));
	const ownAppName = normalizeDesktopSourceName(app.getName());
	return (
		!ALLOW_FRAMELO_WINDOW_CAPTURE &&
		source?.id?.startsWith("window:") === true &&
		appName !== "" &&
		(appName === ownAppName || appName === "framelo")
	);
}

export function getNativeCaptureOutputs(
	recordingsDir: string,
	timestamp: number,
	options?: NativeMacRecordingOptions,
): NativeCaptureOutputs {
	return {
		outputPath: path.join(recordingsDir, `recording-${timestamp}.mp4`),
		systemAudioOutputPath: options?.capturesSystemAudio
			? path.join(recordingsDir, `recording-${timestamp}.system.m4a`)
			: null,
		microphoneOutputPath: options?.capturesMicrophone
			? path.join(recordingsDir, `recording-${timestamp}.mic.m4a`)
			: null,
		webcamOutputPath: options?.captureWebcam
			? path.join(recordingsDir, `recording-${timestamp}-webcam.mp4`)
			: null,
	};
}

/** Points the helper at an area of a display, a window, or a whole display. */
function applyNativeCaptureTarget(
	config: Record<string, unknown>,
	source: SelectedSource,
	visibleWindowBounds: WindowBounds | null,
) {
	const windowId = parseWindowId(source?.id);
	const screenId = Number(source?.display_id);
	const area = getSourceArea(source);

	if (area) {
		config.regionX = area.x;
		config.regionY = area.y;
		config.regionWidth = area.width;
		config.regionHeight = area.height;
		if (Number.isFinite(screenId) && screenId > 0) {
			config.displayId = screenId;
		}
	} else if (windowId && Number.isFinite(windowId)) {
		config.windowId = windowId;
		if (visibleWindowBounds) {
			config.windowX = visibleWindowBounds.x;
			config.windowY = visibleWindowBounds.y;
			config.windowWidth = visibleWindowBounds.width;
			config.windowHeight = visibleWindowBounds.height;
		}
	} else if (Number.isFinite(screenId) && screenId > 0) {
		config.displayId = screenId;
	} else {
		config.displayId = Number(getScreen().getPrimaryDisplay().id);
	}
}

/** The JSON configuration the ScreenCaptureKit helper starts with. */
export function buildNativeCaptureConfig(
	source: SelectedSource,
	options: NativeMacRecordingOptions | undefined,
	outputs: NativeCaptureOutputs,
	visibleWindowBounds: WindowBounds | null,
): Record<string, unknown> {
	const captureQuality = resolveNativeCaptureQuality(readAppSetting, source, () =>
		getScreen().getAllDisplays(),
	);
	const config: Record<string, unknown> = {
		fps: captureQuality.fps,
		videoQuality: captureQuality.encoderQuality,
		videoBitrateScale: captureQuality.bitrateScale,
		outputPath: outputs.outputPath,
		capturesSystemAudio: Boolean(options?.capturesSystemAudio),
		capturesMicrophone: Boolean(options?.capturesMicrophone),
	};

	const excludedProcessIds = getHudCaptureExcludedProcessIds(
		getHudOverlayCaptureProtectionEnabled(),
		process.pid,
	);
	if (excludedProcessIds.length > 0) {
		config.excludedProcessIds = excludedProcessIds;
	}
	if (options?.microphoneDeviceId) {
		config.microphoneDeviceId = options.microphoneDeviceId;
	}
	if (options?.microphoneLabel) {
		config.microphoneLabel = options.microphoneLabel;
	}
	if (outputs.webcamOutputPath) {
		config.webcamOutputPath = outputs.webcamOutputPath;
		config.webcamDeviceId = options?.webcamDeviceId;
		config.webcamLabel = options?.webcamLabel;
	}
	if (outputs.systemAudioOutputPath) {
		config.systemAudioOutputPath = outputs.systemAudioOutputPath;
	}
	if (outputs.microphoneOutputPath) {
		config.microphoneOutputPath = outputs.microphoneOutputPath;
	}

	applyNativeCaptureTarget(config, source, visibleWindowBounds);
	return config;
}
