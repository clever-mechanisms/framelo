import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	RECORDING_FRAME_RATE_OPTIONS,
	RECORDING_MAX_FPS_SETTING,
	RECORDING_QUALITY_OPTIONS,
	RECORDING_QUALITY_SETTING,
} from "../../../src/lib/recordingQuality";
import { compileCaptureConfigProbe } from "../../native/testing/captureConfigProbe";
import { type SwiftProbe, swiftcAvailable } from "../../native/testing/swiftProbe";
import { getSourceRefreshRate, resolveNativeCaptureQuality } from "./captureQuality";

const displays = [
	{ id: 1, displayFrequency: 120 },
	{ id: 2, displayFrequency: 60 },
];

function settings(values: Record<string, unknown>) {
	return (key: string) => values[key] ?? null;
}

describe("getSourceRefreshRate", () => {
	it("uses the display a screen or area source records", () => {
		expect(getSourceRefreshRate({ display_id: "2" }, displays)).toBe(60);
		expect(getSourceRefreshRate({ display_id: "1" }, displays)).toBe(120);
	});

	it("uses the fastest display for a window or an unknown display", () => {
		expect(getSourceRefreshRate({ display_id: "" }, displays)).toBe(120);
		expect(getSourceRefreshRate({ display_id: "99" }, displays)).toBe(120);
		expect(getSourceRefreshRate(null, displays)).toBe(120);
	});

	it("returns null when no display reports a refresh rate", () => {
		expect(getSourceRefreshRate({ display_id: "1" }, [{ id: 1, displayFrequency: 0 }])).toBe(
			null,
		);
		expect(getSourceRefreshRate({}, [])).toBe(null);
	});
});

describe("resolveNativeCaptureQuality", () => {
	it("asks the helpers for exactly their previous encoding by default", () => {
		const resolved = resolveNativeCaptureQuality(
			settings({}),
			{ display_id: "1" },
			() => displays,
		);
		expect(resolved).toEqual({
			fps: 60,
			quality: "balanced",
			bitrateScale: 1,
			encoderQuality: 0.75,
		});
	});

	it("passes the chosen frame rate and preset through", () => {
		const read = settings({
			[RECORDING_MAX_FPS_SETTING]: 30,
			[RECORDING_QUALITY_SETTING]: "compatibility",
		});
		expect(
			resolveNativeCaptureQuality(read, { display_id: "2" }, () => displays),
		).toMatchObject({
			fps: 30,
			quality: "compatibility",
			bitrateScale: 0.5,
		});
	});

	it("records at up to 60 fps when the displays cannot be read", () => {
		const read = settings({ [RECORDING_MAX_FPS_SETTING]: 120 });
		const unavailable = () => {
			throw new Error("screen is not available");
		};
		expect(resolveNativeCaptureQuality(read, { display_id: "1" }, unavailable).fps).toBe(60);
	});

	it("records 120 fps on a 120 Hz display and 60 fps elsewhere", () => {
		const read = settings({ [RECORDING_MAX_FPS_SETTING]: 120 });
		expect(resolveNativeCaptureQuality(read, { display_id: "1" }, () => displays).fps).toBe(
			120,
		);
		expect(resolveNativeCaptureQuality(read, { display_id: "2" }, () => displays).fps).toBe(60);
	});
});

// The helper ignores values outside its accepted ranges and records its own defaults instead.
describe.skipIf(!swiftcAvailable)("native capture quality in the ScreenCaptureKit helper", () => {
	let probe: SwiftProbe | undefined;
	beforeAll(async () => {
		probe = await compileCaptureConfigProbe();
	}, 240_000);
	afterAll(() => probe?.dispose());

	const helperResolves = (config: Record<string, unknown>) =>
		JSON.parse(probe!.output(["config", JSON.stringify(config)]));

	it("keeps Balanced at the helper's own default encoding", () => {
		const balanced = resolveNativeCaptureQuality(
			settings({}),
			{ display_id: "2" },
			() => displays,
		);
		expect(helperResolves({})).toMatchObject({
			fps: balanced.fps,
			quality: balanced.encoderQuality,
			bitrateScale: balanced.bitrateScale,
		});
	});

	it.each(
		RECORDING_QUALITY_OPTIONS.flatMap((quality) =>
			RECORDING_FRAME_RATE_OPTIONS.map((fps) => [quality, fps] as const),
		),
	)("records preset %s at %i fps as asked", (quality, fps) => {
		const resolved = resolveNativeCaptureQuality(
			settings({ [RECORDING_QUALITY_SETTING]: quality, [RECORDING_MAX_FPS_SETTING]: fps }),
			{ display_id: "1" },
			() => displays,
		);
		expect(
			helperResolves({
				fps: resolved.fps,
				videoQuality: resolved.encoderQuality,
				videoBitrateScale: resolved.bitrateScale,
			}),
		).toMatchObject({
			fps: resolved.fps,
			quality: resolved.encoderQuality,
			bitrateScale: resolved.bitrateScale,
		});
	});
});
