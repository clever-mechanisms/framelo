/** The floating preview only exists while recording or counting down. */
export function shouldShowRecordingWebcamPreview({
	webcamEnabled,
	floatingPreviewRequested,
	recordingPreviewActive,
}: {
	webcamEnabled: boolean;
	floatingPreviewRequested: boolean;
	recordingPreviewActive: boolean;
}): boolean {
	return webcamEnabled && recordingPreviewActive && floatingPreviewRequested;
}

/**
 * The HUD only holds the camera while a live preview is on screen: the floating
 * preview during recording/countdown, or the webcam settings popover.
 */
export function shouldStreamHudWebcamPreview({
	editorMode,
	hudWindowVisible,
	webcamEnabled,
	showRecordingWebcamPreview,
	webcamSettingsPreviewOpen,
}: {
	editorMode: boolean;
	hudWindowVisible: boolean;
	webcamEnabled: boolean;
	showRecordingWebcamPreview: boolean;
	webcamSettingsPreviewOpen: boolean;
}): boolean {
	return (
		!editorMode &&
		hudWindowVisible &&
		webcamEnabled &&
		(showRecordingWebcamPreview || webcamSettingsPreviewOpen)
	);
}

export interface WebcamPreviewSize {
	width: number;
	height: number;
}

export type WebcamPreviewResizeHandle = "nw" | "ne" | "sw" | "se";

export const WEBCAM_PREVIEW_RESIZE_HANDLES: WebcamPreviewResizeHandle[] = ["nw", "ne", "sw", "se"];
export const WEBCAM_PREVIEW_SIZE_STORAGE_KEY = "framelo.webcam-preview-size";
export const DEFAULT_WEBCAM_PREVIEW_SIZE: WebcamPreviewSize = { width: 288, height: 288 };
const WEBCAM_PREVIEW_MIN_SIZE = 120;
const WEBCAM_PREVIEW_MAX_SIZE = 480;

function clampWebcamPreviewDimension(value: number, max = WEBCAM_PREVIEW_MAX_SIZE): number {
	return Math.min(
		Math.max(value, WEBCAM_PREVIEW_MIN_SIZE),
		Math.min(max, WEBCAM_PREVIEW_MAX_SIZE),
	);
}

export function parseWebcamPreviewSize(stored: string | null): WebcamPreviewSize {
	try {
		const { width, height } = JSON.parse(stored ?? "");
		if (Number.isFinite(width) && Number.isFinite(height)) {
			return {
				width: clampWebcamPreviewDimension(width),
				height: clampWebcamPreviewDimension(height),
			};
		}
	} catch {
		// Missing or corrupt preference: fall back to the default size.
	}
	return DEFAULT_WEBCAM_PREVIEW_SIZE;
}

// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): apps/desktop/src-tauri/src/camera.rs
// (CameraPreviewShape, CameraPreviewState) and apps/desktop/src/components/CameraPreviewChrome.tsx
export type WebcamPreviewShape = "circle" | "rounded" | "square";
export const WEBCAM_PREVIEW_SHAPES: WebcamPreviewShape[] = ["circle", "rounded", "square"];

export interface WebcamPreviewAppearance {
	shape: WebcamPreviewShape;
	mirrored: boolean;
}

export const WEBCAM_PREVIEW_APPEARANCE_STORAGE_KEY = "framelo.webcam-preview-appearance";
// The preview has always been a mirrored rounded square, so that stays the default.
export const DEFAULT_WEBCAM_PREVIEW_APPEARANCE: WebcamPreviewAppearance = {
	shape: "rounded",
	mirrored: true,
};

export function parseWebcamPreviewAppearance(stored: string | null): WebcamPreviewAppearance {
	try {
		const parsed = JSON.parse(stored ?? "");
		if (parsed && typeof parsed === "object") {
			return {
				shape: WEBCAM_PREVIEW_SHAPES.includes(parsed.shape)
					? parsed.shape
					: DEFAULT_WEBCAM_PREVIEW_APPEARANCE.shape,
				mirrored:
					typeof parsed.mirrored === "boolean"
						? parsed.mirrored
						: DEFAULT_WEBCAM_PREVIEW_APPEARANCE.mirrored,
			};
		}
	} catch {
		// Missing or corrupt preference: fall back to the default appearance.
	}
	return DEFAULT_WEBCAM_PREVIEW_APPEARANCE;
}

/** Saves the preview's size or appearance under its storage key. */
export function saveWebcamPreviewPreference(key: string, value: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Keep the preview working when preferences cannot be saved.
	}
}

export type WebcamPreviewSizePreset = "small" | "medium" | "large";
export const WEBCAM_PREVIEW_SIZE_PRESETS: Record<WebcamPreviewSizePreset, number> = {
	small: 192,
	medium: DEFAULT_WEBCAM_PREVIEW_SIZE.width,
	large: 416,
};

/** A circle is always drawn square, using the smaller side of the remembered size. */
export function getWebcamPreviewDisplaySize(
	size: WebcamPreviewSize,
	shape: WebcamPreviewShape,
): WebcamPreviewSize {
	if (shape !== "circle" || size.width === size.height) {
		return size;
	}
	const side = Math.min(size.width, size.height);
	return { width: side, height: side };
}

export function getWebcamPreviewSizePreset(
	size: WebcamPreviewSize,
): WebcamPreviewSizePreset | null {
	if (size.width !== size.height) {
		return null;
	}
	const presets = Object.keys(WEBCAM_PREVIEW_SIZE_PRESETS) as WebcamPreviewSizePreset[];
	return presets.find((preset) => WEBCAM_PREVIEW_SIZE_PRESETS[preset] === size.width) ?? null;
}

/**
 * Presets grow the preview up and to the left from its bottom-right anchor, so they are
 * limited by the space between the anchor and the viewport's top-left corner.
 */
export function resizeWebcamPreviewToPreset(
	preset: WebcamPreviewSizePreset,
	anchor?: { right: number; bottom: number },
): WebcamPreviewSize {
	const side = WEBCAM_PREVIEW_SIZE_PRESETS[preset];
	return {
		width: clampWebcamPreviewDimension(side, anchor?.right),
		height: clampWebcamPreviewDimension(side, anchor?.bottom),
	};
}

/** Rounded corners scale with the preview so every size keeps the default's proportions. */
export function getWebcamPreviewBorderRadius(
	shape: WebcamPreviewShape,
	size: WebcamPreviewSize,
): string {
	if (shape === "circle") {
		return "50%";
	}
	if (shape === "square") {
		return "0px";
	}
	return `${Math.round(Math.min(size.width, size.height) / 12)}px`;
}

/**
 * The preview is anchored by its bottom-right corner (CSS right/bottom plus a translate
 * offset), so growing it from an east/south handle also shifts the offset to keep the
 * opposite edge in place. The dragged edge is never pushed past the viewport.
 * `keepSquare` keeps both sides equal, for the circle shape.
 */
export function resizeWebcamPreview(
	handle: WebcamPreviewResizeHandle,
	start: { left: number; top: number; right: number; bottom: number },
	deltaX: number,
	deltaY: number,
	viewport: WebcamPreviewSize,
	keepSquare = false,
): WebcamPreviewSize & { shiftX: number; shiftY: number } {
	const growsEast = handle.endsWith("e");
	const growsSouth = handle.startsWith("s");
	const startWidth = start.right - start.left;
	const startHeight = start.bottom - start.top;
	const rawWidth = startWidth + (growsEast ? deltaX : -deltaX);
	const rawHeight = startHeight + (growsSouth ? deltaY : -deltaY);
	const maxWidth = growsEast ? viewport.width - start.left : start.right;
	const maxHeight = growsSouth ? viewport.height - start.top : start.bottom;
	let width = clampWebcamPreviewDimension(rawWidth, maxWidth);
	let height = clampWebcamPreviewDimension(rawHeight, maxHeight);
	if (keepSquare) {
		// Follow whichever axis the pointer moved further along.
		width = clampWebcamPreviewDimension(
			Math.abs(rawWidth - startWidth) >= Math.abs(rawHeight - startHeight)
				? rawWidth
				: rawHeight,
			Math.min(maxWidth, maxHeight),
		);
		height = width;
	}

	return {
		width,
		height,
		shiftX: growsEast ? width - startWidth : 0,
		shiftY: growsSouth ? height - startHeight : 0,
	};
}
