import { isFiniteNumber, isRecord } from "../../../src/lib/valueNormalization";
import {
	type MicrophoneChunkTimingEvent,
	type MicrophonePauseInterval,
	summarizeMicrophoneChunkTiming,
} from "./diagnostics";

// Every reader below takes untrusted renderer input and keeps only well-formed values.

function isNonNegativeNumber(value: unknown): value is number {
	return isFiniteNumber(value) && value >= 0;
}

/** A rounded, non-negative copy of a finite number, else null. */
function roundedNonNegativeOrNull(value: unknown) {
	return isFiniteNumber(value) ? Math.max(0, Math.round(value)) : null;
}

/** `{ [key]: rounded value }` when `value` is a finite number ≥ `min`, else `{}`. */
function roundedFieldAtLeast<K extends string>(
	key: K,
	value: unknown,
	min = 0,
): Partial<Record<K, number>> {
	return isFiniteNumber(value) && value >= min
		? ({ [key]: Math.round(value) } as Record<K, number>)
		: {};
}

/** `{ [key]: value }` when `value` passes `accept`, else `{}`. */
function fieldIf<K extends string, V>(
	key: K,
	value: unknown,
	accept: (value: unknown) => value is V,
): Partial<Record<K, V>> {
	return accept(value) ? ({ [key]: value } as Record<K, V>) : {};
}

function isString(value: unknown): value is string {
	return typeof value === "string";
}

function isPrimitive(value: unknown): value is boolean | number | string {
	return typeof value === "boolean" || typeof value === "number" || typeof value === "string";
}

/** The entries `pick` accepts, or null when `value` is not an array or none are valid. */
function pickValidEntries<T>(value: unknown, pick: (entry: unknown) => T | null): T[] | null {
	if (!Array.isArray(value)) {
		return null;
	}
	const entries = value.map(pick).filter((entry): entry is T => entry !== null);
	return entries.length > 0 ? entries : null;
}

function pickPrimitiveRecord(value: unknown) {
	if (!isRecord(value)) {
		return null;
	}
	const entries = Object.entries(value).filter(
		(entry): entry is [string, boolean | number | string] => isPrimitive(entry[1]),
	);
	return entries.length > 0 ? Object.fromEntries(entries) : null;
}

function pickMicrophoneChunkEvent(event: unknown): MicrophoneChunkTimingEvent | null {
	if (!isRecord(event)) {
		return null;
	}
	const { index, size, elapsedMs } = event;
	if (
		!isNonNegativeNumber(index) ||
		!isNonNegativeNumber(size) ||
		!isNonNegativeNumber(elapsedMs)
	) {
		return null;
	}
	return {
		index: Math.round(index),
		size: Math.round(size),
		elapsedMs: Math.round(elapsedMs),
		deltaMs: roundedNonNegativeOrNull(event.deltaMs),
		...roundedFieldAtLeast("recordedElapsedMs", event.recordedElapsedMs),
		recordedDeltaMs: roundedNonNegativeOrNull(event.recordedDeltaMs),
	};
}

function pickMicrophonePauseInterval(interval: unknown): MicrophonePauseInterval | null {
	if (!isRecord(interval) || !isNonNegativeNumber(interval.startElapsedMs)) {
		return null;
	}
	const startElapsedMs = Math.max(0, Math.round(interval.startElapsedMs));
	return {
		startElapsedMs,
		...roundedFieldAtLeast("endElapsedMs", interval.endElapsedMs, startElapsedMs),
		...roundedFieldAtLeast("durationMs", interval.durationMs),
	};
}

function pickAudioInputDevice(device: unknown) {
	if (!isRecord(device) || !isString(device.deviceId)) {
		return null;
	}
	return {
		deviceId: device.deviceId,
		...fieldIf("groupId", device.groupId, isString),
		label: isString(device.label) ? device.label : "",
	};
}

export type MicrophoneSidecarOptions = {
	startDelayMs?: number;
	browserMicrophoneProfile?: string;
	requestedBrowserMicrophoneProfile?: string | null;
	requestedConstraints?: unknown;
	mediaTrackSettings?: Record<string, boolean | number | string>;
	audioInputDevices?: unknown;
	mediaRecorder?: unknown;
	chunkEvents?: unknown;
	pauseIntervals?: unknown;
};

function isNumber(value: unknown): value is number {
	return typeof value === "number";
}

function roundedNumberField<K extends string>(key: K, value: unknown): Partial<Record<K, number>> {
	return isNumber(value) ? ({ [key]: Math.round(value) } as Record<K, number>) : {};
}

function pickMediaRecorderInfo(value: unknown) {
	if (!isRecord(value)) return null;
	return {
		...fieldIf("mimeType", value.mimeType, isString),
		...roundedNumberField("audioBitsPerSecond", value.audioBitsPerSecond),
		...roundedNumberField("timesliceMs", value.timesliceMs),
	};
}

/** The start delay and the microphone setup the renderer asked for. */
function pickMicrophoneRequestMetadata(options: MicrophoneSidecarOptions) {
	return {
		...roundedFieldAtLeast("startDelayMs", options.startDelayMs),
		...fieldIf("browserMicrophoneProfile", options.browserMicrophoneProfile, isString),
		...fieldIf(
			"requestedBrowserMicrophoneProfile",
			options.requestedBrowserMicrophoneProfile,
			isString,
		),
		...fieldIf("requestedConstraints", options.requestedConstraints, isRecord),
	};
}

/** `{ [key]: value }` when `value` is present, else `{}`. */
function presentField<K extends string, V>(key: K, value: V | null): Partial<Record<K, V>> {
	return value ? ({ [key]: value } as Record<K, V>) : {};
}

/** The timing metadata saved next to a browser microphone sidecar (only what was valid). */
export function buildMicrophoneSidecarMetadata(options: MicrophoneSidecarOptions = {}) {
	const mediaRecorder = pickMediaRecorderInfo(options.mediaRecorder);
	const chunkEvents = pickValidEntries(options.chunkEvents, pickMicrophoneChunkEvent);
	const pauseIntervals = pickValidEntries(options.pauseIntervals, pickMicrophonePauseInterval);
	const chunkTiming =
		chunkEvents || pauseIntervals
			? summarizeMicrophoneChunkTiming(
					chunkEvents,
					pauseIntervals,
					mediaRecorder?.timesliceMs,
				)
			: null;
	const recorderFields =
		mediaRecorder && Object.keys(mediaRecorder).length > 0 ? mediaRecorder : null;
	return {
		...pickMicrophoneRequestMetadata(options),
		...presentField("mediaTrackSettings", pickPrimitiveRecord(options.mediaTrackSettings)),
		...presentField(
			"audioInputDevices",
			pickValidEntries(options.audioInputDevices, pickAudioInputDevice),
		),
		...presentField("mediaRecorder", recorderFields),
		...presentField("chunkEvents", chunkEvents),
		...presentField("pauseIntervals", pauseIntervals),
		...presentField("chunkTiming", chunkTiming),
	};
}
