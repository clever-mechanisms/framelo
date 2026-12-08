import type { DeviceOption } from "./popovers/launchPopoverTypes";

export type RecordingSourceKind = "screen" | "window" | "area";

/** What kind of capture target a selected source is, from its type or id prefix. */
export function getRecordingSourceKind(
	source: { id?: string; sourceType?: string } | null | undefined,
): RecordingSourceKind {
	if (source?.sourceType === "window" || source?.id?.startsWith("window:")) return "window";
	if (source?.sourceType === "area" || source?.id?.startsWith("area:")) return "area";
	return "screen";
}

const DEVICE_ROLE_PREFIX = /^default\s+-\s+/i;
// "(Built-in)", "(Virtual)" and USB vendor:product ids such as "(046d:085e)". The space
// before it is left for trim(): a leading `\s*` would rescan long runs of spaces.
const DEVICE_HARDWARE_SUFFIX = /\((built-in|virtual|[0-9a-f]{4}:[0-9a-f]{4})\)\s*$/i;

/** A device name without the system role prefix and hardware suffixes, for menus and tooltips. */
export function getShortDeviceLabel(label: string): string {
	const short = label.replace(DEVICE_ROLE_PREFIX, "").replace(DEVICE_HARDWARE_SUFFIX, "").trim();
	return short || label.trim();
}

export type DeviceRole = "default";

// Chromium names role entries "<Role> - <device>", the role word in the app's language.
// One `\s` before the dash: the role word absorbs any others, and matching stays linear.
const ROLE_ENTRY_PREFIX = /^[^-]+?\s-\s+/;

/**
 * Chromium lists the system's default input as an extra entry next to the real
 * device. `name` is the device it follows.
 */
export function describeDevice(device: DeviceOption): { role: DeviceRole | null; name: string } {
	if (!hasDeviceRole(device)) {
		return { role: null, name: getShortDeviceLabel(device.label) };
	}
	return {
		role: "default",
		name: getShortDeviceLabel(device.label.replace(ROLE_ENTRY_PREFIX, "")),
	};
}

/** Whether a device is Chromium's "default" role entry. */
export function hasDeviceRole(device: DeviceOption): boolean {
	return device.deviceId === "default";
}

export type DeviceKind = "microphone" | "camera";

// The pill's icon already says what the device is, so the bar drops the
// generic word: "MacBook Pro Microphone" -> "MacBook Pro",
// "FaceTime HD Camera" -> "FaceTime". They match one space before the word and leave the
// rest to trim(), so a long run of spaces is not rescanned from every position.
const PILL_DEVICE_SUFFIX: Record<DeviceKind, RegExp> = {
	microphone: /\s(microphone|mic)$/i,
	camera: /\s(?:(?:hd|fhd|4k)\s+)?(camera|webcam)$/i,
};
const VIDEO_QUALITY_ONLY = /^(hd|fhd|4k)$/i;

/** A device name short enough for a recorder bar pill. */
export function getPillDeviceLabel(label: string, kind: DeviceKind): string {
	const short = getShortDeviceLabel(label);
	const pill = short.replace(PILL_DEVICE_SUFFIX[kind], "").trim();
	// "HD Camera" alone says nothing once the generic word goes.
	return pill && !VIDEO_QUALITY_ONLY.test(pill) ? pill : short;
}

/** The first device matching one of the ids, in order of preference. */
export function findDevice(
	devices: DeviceOption[],
	...deviceIds: Array<string | undefined>
): DeviceOption | undefined {
	for (const deviceId of deviceIds) {
		if (!deviceId) continue;
		const device = devices.find((entry) => entry.deviceId === deviceId);
		if (device) return device;
	}
	return undefined;
}
