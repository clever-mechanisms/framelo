import type { CropRegion } from "@/lib/scene/model/framing";
import { normalizeWebcamCropRegion } from "@/lib/scene/webcam/webcamOverlay";
import { clamp } from "@/lib/valueNormalization";

/** What a drag or arrow key on the crop control changes: the whole crop, or one corner. */
export type CropHandle = "move" | "nw" | "ne" | "sw" | "se";

export const MIN_CROP_SIZE = 0.08;
const KEYBOARD_STEP = 0.01;
const KEYBOARD_FAST_STEP = 0.05;

/** The same crop seen in a mirrored preview (and back). */
export function flipCropHorizontally(cropRegion: CropRegion): CropRegion {
	const crop = normalizeWebcamCropRegion(cropRegion);
	return {
		...crop,
		x: clamp(1 - crop.x - crop.width, 0, 1 - crop.width),
	};
}

/** Moves the crop, or drags one corner, by a delta in 0–1 units; keeps it inside and above the minimum size. */
export function resizeCrop(
	cropRegion: CropRegion,
	handle: CropHandle,
	deltaX: number,
	deltaY: number,
) {
	const crop = normalizeWebcamCropRegion(cropRegion);

	if (handle === "move") {
		return normalizeWebcamCropRegion({
			...crop,
			x: clamp(crop.x + deltaX, 0, 1 - crop.width),
			y: clamp(crop.y + deltaY, 0, 1 - crop.height),
		});
	}

	let left = crop.x;
	let top = crop.y;
	let right = crop.x + crop.width;
	let bottom = crop.y + crop.height;

	if (handle === "nw" || handle === "sw") {
		left = clamp(left + deltaX, 0, right - MIN_CROP_SIZE);
	}
	if (handle === "ne" || handle === "se") {
		right = clamp(right + deltaX, left + MIN_CROP_SIZE, 1);
	}
	if (handle === "nw" || handle === "ne") {
		top = clamp(top + deltaY, 0, bottom - MIN_CROP_SIZE);
	}
	if (handle === "sw" || handle === "se") {
		bottom = clamp(bottom + deltaY, top + MIN_CROP_SIZE, 1);
	}

	return normalizeWebcamCropRegion({
		x: left,
		y: top,
		width: right - left,
		height: bottom - top,
	});
}

/** The step an arrow key moves the crop by (larger with Shift), or null for other keys. */
export function getKeyboardCropDelta(event: { key: string; shiftKey: boolean }) {
	const step = event.shiftKey ? KEYBOARD_FAST_STEP : KEYBOARD_STEP;
	if (event.key === "ArrowLeft") {
		return { x: -step, y: 0 };
	}
	if (event.key === "ArrowRight") {
		return { x: step, y: 0 };
	}
	if (event.key === "ArrowUp") {
		return { x: 0, y: -step };
	}
	if (event.key === "ArrowDown") {
		return { x: 0, y: step };
	}
	return null;
}
