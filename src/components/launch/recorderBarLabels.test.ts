import { describe, expect, it } from "vitest";
import {
	describeDevice,
	findDevice,
	getPillDeviceLabel,
	getRecordingSourceKind,
	getShortDeviceLabel,
	hasDeviceRole,
} from "./recorderBarLabels";

describe("getRecordingSourceKind", () => {
	it("reads the source type first and falls back to the id prefix", () => {
		expect(getRecordingSourceKind({ id: "screen:1:0", sourceType: "screen" })).toBe("screen");
		expect(getRecordingSourceKind({ id: "window:101:0" })).toBe("window");
		expect(getRecordingSourceKind({ id: "x", sourceType: "window" })).toBe("window");
		expect(getRecordingSourceKind({ id: "area:1", sourceType: "area" })).toBe("area");
		expect(getRecordingSourceKind({ id: "area:2" })).toBe("area");
	});

	it("treats unknown or missing sources as a screen", () => {
		expect(getRecordingSourceKind(null)).toBe("screen");
	});
});

describe("getShortDeviceLabel", () => {
	it("drops the system role prefix and hardware suffixes", () => {
		expect(getShortDeviceLabel("Default - MacBook Pro Microphone (Built-in)")).toBe(
			"MacBook Pro Microphone",
		);
		expect(getShortDeviceLabel("Logitech BRIO (046d:085e)")).toBe("Logitech BRIO");
	});

	it("keeps meaningful parentheses and never returns an empty label", () => {
		expect(getShortDeviceLabel("Headset (Jabra Evolve)")).toBe("Headset (Jabra Evolve)");
		expect(getShortDeviceLabel("AirPods Pro")).toBe("AirPods Pro");
		expect(getShortDeviceLabel("(Built-in)")).toBe("(Built-in)");
	});
});

describe("describeDevice", () => {
	it("names the device a role entry follows, in any language", () => {
		expect(
			describeDevice({
				deviceId: "default",
				label: "Default - MacBook Pro Microphone (Built-in)",
			}),
		).toEqual({ role: "default", name: "MacBook Pro Microphone" });
		expect(describeDevice({ deviceId: "default", label: "Standard - AirPods Pro" })).toEqual({
			role: "default",
			name: "AirPods Pro",
		});
	});

	it("leaves real devices alone, even with a dash in their name", () => {
		expect(
			describeDevice({ deviceId: "mic-1", label: "MacBook Pro Microphone (Built-in)" }),
		).toEqual({ role: null, name: "MacBook Pro Microphone" });
		expect(describeDevice({ deviceId: "usb", label: "Yeti - Stereo" })).toEqual({
			role: null,
			name: "Yeti - Stereo",
		});
		expect(hasDeviceRole({ deviceId: "mic-1", label: "Default - Yeti" })).toBe(false);
		expect(hasDeviceRole({ deviceId: "default", label: "Default - Yeti" })).toBe(true);
	});
});

describe("getPillDeviceLabel", () => {
	it("shortens the generic device word the pill icon already shows", () => {
		expect(
			getPillDeviceLabel("Default - MacBook Pro Microphone (Built-in)", "microphone"),
		).toBe("MacBook Pro");
		expect(getPillDeviceLabel("Headset Mic", "microphone")).toBe("Headset");
		expect(getPillDeviceLabel("FaceTime HD Camera (Built-in)", "camera")).toBe("FaceTime");
		expect(getPillDeviceLabel("iPhone Camera", "camera")).toBe("iPhone");
		expect(getPillDeviceLabel("Integrated Webcam", "camera")).toBe("Integrated");
	});

	it("keeps names that are only the generic word or have no suffix", () => {
		expect(getPillDeviceLabel("Microphone", "microphone")).toBe("Microphone");
		expect(getPillDeviceLabel("HD Camera", "camera")).toBe("HD Camera");
		expect(getPillDeviceLabel("Camera", "camera")).toBe("Camera");
		expect(getPillDeviceLabel("AirPods Pro", "microphone")).toBe("AirPods Pro");
		expect(getPillDeviceLabel("Logitech BRIO (046d:085e)", "camera")).toBe("Logitech BRIO");
		// Only the matching kind is shortened.
		expect(getPillDeviceLabel("Studio Camera", "microphone")).toBe("Studio Camera");
	});
});

describe("label patterns", () => {
	it("strip extra whitespace around suffixes and role prefixes", () => {
		expect(getShortDeviceLabel("Logitech BRIO \t (046d:085e)  ")).toBe("Logitech BRIO");
		expect(getPillDeviceLabel("Headset   Mic", "microphone")).toBe("Headset");
		expect(getPillDeviceLabel("FaceTime  HD   Camera", "camera")).toBe("FaceTime");
		expect(getPillDeviceLabel("Studio  4K Webcam", "camera")).toBe("Studio");
		expect(describeDevice({ deviceId: "default", label: "Standard   -  AirPods Pro" })).toEqual(
			{
				role: "default",
				name: "AirPods Pro",
			},
		);
		// The role word needs at least one character before the space and the dash.
		expect(describeDevice({ deviceId: "default", label: " - AirPods" }).name).toBe("- AirPods");
	});

	it("stay fast on long runs of whitespace", () => {
		const spaces = " ".repeat(50_000);
		const started = performance.now();
		getShortDeviceLabel(`a${spaces}b`);
		getPillDeviceLabel(`a${spaces}b`, "microphone");
		getPillDeviceLabel(`a${spaces}hd${spaces}b`, "camera");
		describeDevice({ deviceId: "default", label: `a${spaces}b` });
		expect(performance.now() - started).toBeLessThan(500);
	});
});

describe("findDevice", () => {
	const devices = [
		{ deviceId: "default", label: "Default - Mic" },
		{ deviceId: "usb", label: "USB Mic" },
	];

	it("returns the first id that matches a device", () => {
		expect(findDevice(devices, undefined, "missing", "usb", "default")?.label).toBe("USB Mic");
		expect(findDevice(devices, "default")?.deviceId).toBe("default");
		expect(findDevice(devices, undefined, "missing")).toBeUndefined();
	});
});
