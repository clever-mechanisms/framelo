import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileCaptureConfigProbe } from "./testing/captureConfigProbe";
import { type SwiftProbe, swiftcAvailable } from "./testing/swiftProbe";

type Resolved = {
	fps: number;
	quality: number;
	bitrateScale: number;
	window: number[] | null;
	region: number[] | null;
	specificMicrophone: boolean;
};

// Compile the helper's config file and run it against fixed input, so no real
// microphone, display or permission prompt is involved.
describe.skipIf(!swiftcAvailable)("recorder config", () => {
	let probe: SwiftProbe | undefined;
	beforeAll(async () => {
		probe = await compileCaptureConfigProbe();
	}, 240_000);
	afterAll(() => probe?.dispose());

	const run = (...args: string[]) => probe!.output(args).trim();
	const resolve = (config: Record<string, unknown>): Resolved =>
		JSON.parse(run("config", JSON.stringify(config)));

	it("falls back to 60 fps and the default quality and bitrate when they are missing or out of range", () => {
		const defaults = { fps: 60, quality: 0.75, bitrateScale: 1 };
		expect(resolve({})).toMatchObject(defaults);
		expect(resolve({ fps: 0, videoQuality: 0.05, videoBitrateScale: 0.2 })).toMatchObject(
			defaults,
		);
		expect(resolve({ fps: 2 ** 31, videoQuality: 1.5, videoBitrateScale: 5 })).toMatchObject(
			defaults,
		);
		expect(resolve({ fps: 30, videoQuality: 0.9, videoBitrateScale: 0.5 })).toMatchObject({
			fps: 30,
			quality: 0.9,
			bitrateScale: 0.5,
		});
		expect(resolve({ fps: 1, videoQuality: 0.1, videoBitrateScale: 4 })).toMatchObject({
			fps: 1,
			quality: 0.1,
			bitrateScale: 4,
		});
	});

	it("uses a window frame or display area only when all four values are there and not empty", () => {
		expect(
			resolve({ windowX: 10, windowY: 20, windowWidth: 300, windowHeight: 200 }),
		).toMatchObject({ window: [10, 20, 300, 200], region: null });
		expect(resolve({ windowX: 10, windowY: 20, windowWidth: 300 }).window).toBeNull();
		expect(
			resolve({ windowX: 10, windowY: 20, windowWidth: 0, windowHeight: 200 }).window,
		).toBeNull();
		expect(
			resolve({ regionX: -1440, regionY: 0, regionWidth: 800, regionHeight: 600 }),
		).toMatchObject({ window: null, region: [-1440, 0, 800, 600] });
		expect(
			resolve({ regionX: 0, regionY: 0, regionWidth: 800, regionHeight: -1 }).region,
		).toBeNull();
	});

	it("asks for a particular microphone only when a label or device ID is more than whitespace", () => {
		expect(resolve({}).specificMicrophone).toBe(false);
		expect(
			resolve({ microphoneLabel: "  ", microphoneDeviceId: "\n" }).specificMicrophone,
		).toBe(false);
		expect(resolve({ microphoneLabel: "Shure MV7" }).specificMicrophone).toBe(true);
		expect(resolve({ microphoneDeviceId: "usb-mv7" }).specificMicrophone).toBe(true);
	});

	it.each([
		["Shure MV7 (14ed:1012)", "Shure MV7"],
		["Mic (Built-in)", "Mic"],
		["Name (A) (B)", "Name (A)"],
		["(Only)", "<none>"],
		["Plain", "<none>"],
		["Mic (unclosed", "<none>"],
		["", "<none>"],
	])("strips the Chromium suffix from %j", (label, expected) => {
		expect(run("undecorated", label)).toBe(expected);
	});

	it.each([
		// Chromium's deviceId is a per-origin hash that never matches a uniqueID.
		["Shure MV7 (14ed:1012)", "d4488ddaa3f0f10c", "usb-mv7"],
		["Foo (Pro)", "", "foo-pro"],
		["Shure MV7", "built-in", "usb-mv7"],
		["Foo (USB)", "built-in", "built-in"],
		["Foo (USB)", "", "foo"],
		["Default - MacBook Pro Microphone (Built-in)", "default", "<none>"],
		["Unknown Mic (Virtual)", "", "<none>"],
		["", "", "<none>"],
		["Twin Mic", "chromium-twin-2", "<none>"],
		["Twin Mic (USB)", "chromium-twin-2", "<none>"],
		["Twin Mic", "twin-2", "twin-2"],
		["Twin Mic (USB)", "twin-2", "twin-2"],
		["Twin (Studio)", "chromium-studio-2", "<none>"],
		["Twin (Studio)", "studio-2", "studio-2"],
		["Twin (Studio) (USB)", "chromium-studio-2", "<none>"],
	])("resolves microphone label %j with device ID %j to %j", (label, deviceId, expected) => {
		expect(run("match", label, deviceId)).toBe(expected);
	});
});
