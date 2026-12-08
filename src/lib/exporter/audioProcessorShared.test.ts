import { describe, expect, it } from "vitest";
import {
	AUDIO_NORMALIZE_MAX_GAIN,
	AUDIO_NORMALIZE_MIN_GAIN,
	AUDIO_NORMALIZE_PEAK_CEILING_LINEAR,
	AUDIO_NORMALIZE_TARGET_DBFS,
} from "@/lib/scene/model/audioTypes";
import {
	countPrimingFrames,
	measureAudioBufferLoudness,
	resolveAudioRegionGain,
	resolveSourceTrackGain,
	softLimitNormalizedPeaksInPlace,
} from "./audioProcessorShared";

function makeSineAudioBuffer(
	rmsDbfs: number,
	durationSec: number,
	sampleRate = 48_000,
	options: { silentPrefixSec?: number; silentSuffixSec?: number } = {},
): AudioBuffer {
	const prefixFrames = Math.round((options.silentPrefixSec ?? 0) * sampleRate);
	const activeFrames = Math.round(durationSec * sampleRate);
	const suffixFrames = Math.round((options.silentSuffixSec ?? 0) * sampleRate);
	const totalFrames = prefixFrames + activeFrames + suffixFrames;
	const data = new Float32Array(totalFrames);
	// Peak of a sine wave is RMS * sqrt(2)
	const peak = 10 ** (rmsDbfs / 20) * Math.SQRT2;
	for (let i = 0; i < activeFrames; i += 1) {
		data[prefixFrames + i] = peak * Math.sin((2 * Math.PI * 440 * i) / sampleRate);
	}
	return {
		sampleRate,
		length: totalFrames,
		duration: totalFrames / sampleRate,
		numberOfChannels: 1,
		getChannelData: () => data,
	} as unknown as AudioBuffer;
}

describe("countPrimingFrames", () => {
	it("drops the AAC priming that an iTunSMPB tag puts before the start time", () => {
		expect(countPrimingFrames(0.044, 0, 48_000)).toBe(2112);
	});

	it("drops the AAC priming that an edit list gives negative timestamps", () => {
		expect(countPrimingFrames(0, -44_000, 48_000)).toBe(2112);
	});

	it("keeps everything when the stream starts at its first packet or is unknown", () => {
		expect(countPrimingFrames(0, 0, 48_000)).toBe(0);
		expect(countPrimingFrames(2.5, 2_500_000, 48_000)).toBe(0);
		expect(countPrimingFrames(undefined, 0, 48_000)).toBe(0);
		expect(countPrimingFrames(0.044, null, 48_000)).toBe(0);
	});
});

describe("measureAudioBufferLoudness", () => {
	it("boosts a quiet -32 dBFS mic to the -16 dBFS target without clipping", () => {
		const buffer = makeSineAudioBuffer(-32, 1);
		const result = measureAudioBufferLoudness(buffer);

		expect(result.isSilent).toBe(false);
		expect(result.activeRmsDbfs).toBeCloseTo(-32, 1);
		const expectedGain = 10 ** ((AUDIO_NORMALIZE_TARGET_DBFS - -32) / 20);
		expect(result.makeupGain).toBeCloseTo(expectedGain, 2);
		expect(result.peakLinear * result.makeupGain).toBeLessThan(
			AUDIO_NORMALIZE_PEAK_CEILING_LINEAR,
		);
	});

	it("gates out silent pauses so speech loudness is not dragged down", () => {
		const continuous = measureAudioBufferLoudness(makeSineAudioBuffer(-30, 1));
		const withPauses = measureAudioBufferLoudness(
			makeSineAudioBuffer(-30, 1, 48_000, { silentPrefixSec: 2, silentSuffixSec: 2 }),
		);

		expect(withPauses.isSilent).toBe(false);
		expect(withPauses.activeRmsDbfs).toBeCloseTo(continuous.activeRmsDbfs, 1);
		expect(withPauses.makeupGain).toBeCloseTo(continuous.makeupGain, 2);
	});

	it("attenuates already-loud -6 dBFS audio cleanly toward target so it never clips", () => {
		const buffer = makeSineAudioBuffer(-6, 1);
		const result = measureAudioBufferLoudness(buffer);

		expect(result.isSilent).toBe(false);
		expect(result.activeRmsDbfs).toBeCloseTo(-6, 1);
		expect(result.makeupGain).toBeCloseTo(10 ** (-10 / 20), 2);
		expect(result.makeupGain).toBeLessThan(1);
	});

	it("bounds extreme boost at +18 dB and extreme attenuation at -12 dB", () => {
		const veryQuiet = measureAudioBufferLoudness(makeSineAudioBuffer(-45, 1));
		expect(veryQuiet.isSilent).toBe(false);
		expect(veryQuiet.makeupGain).toBeCloseTo(AUDIO_NORMALIZE_MAX_GAIN, 3);

		const fullScaleSquare = new Float32Array(48_000).fill(1);
		const veryLoud = measureAudioBufferLoudness({
			sampleRate: 48_000,
			length: fullScaleSquare.length,
			numberOfChannels: 1,
			getChannelData: () => fullScaleSquare,
		} as unknown as AudioBuffer);
		expect(veryLoud.isSilent).toBe(false);
		expect(veryLoud.makeupGain).toBeCloseTo(AUDIO_NORMALIZE_MIN_GAIN, 3);
	});

	it("does not amplify pure silence or sub-gate room noise to infinity", () => {
		const silentData = new Float32Array(48_000);
		const silent = measureAudioBufferLoudness({
			sampleRate: 48_000,
			length: silentData.length,
			numberOfChannels: 1,
			getChannelData: () => silentData,
		} as unknown as AudioBuffer);
		expect(silent.isSilent).toBe(true);
		expect(silent.makeupGain).toBe(1);

		const noiseFloor = measureAudioBufferLoudness(makeSineAudioBuffer(-60, 1));
		expect(noiseFloor.isSilent).toBe(true);
		expect(noiseFloor.makeupGain).toBe(1);

		// Missing getChannelData on stub buffers returns unity safely
		expect(measureAudioBufferLoudness({ numberOfChannels: 2 } as AudioBuffer).makeupGain).toBe(
			1,
		);
	});
});

describe("softLimitNormalizedPeaksInPlace", () => {
	it("protects normalized peaks under the -1 dBFS ceiling while keeping normal levels linear", () => {
		const samples = new Float32Array([-3.0, -0.5, 0, 0.5, 0.85, 2.5]);
		const buffer = {
			numberOfChannels: 1,
			getChannelData: () => samples,
		} as unknown as AudioBuffer;

		expect(softLimitNormalizedPeaksInPlace(buffer)).toBe(true);
		expect(samples[1]).toBe(-0.5);
		expect(samples[3]).toBe(0.5);
		expect(Math.abs(samples[0])).toBeLessThanOrEqual(AUDIO_NORMALIZE_PEAK_CEILING_LINEAR);
		expect(samples[4]).toBeGreaterThan(0.75);
		expect(samples[4]).toBeLessThan(0.85);
		expect(samples[5]).toBeLessThanOrEqual(AUDIO_NORMALIZE_PEAK_CEILING_LINEAR);
	});
});

describe("gain resolution with loudness normalization", () => {
	it("allows normalized AudioRegion and source track gains above 1.0 up to the +18 dB cap", () => {
		expect(resolveAudioRegionGain({ volume: 1, normalize: true }, 4.5)).toBe(4.5);
		expect(resolveAudioRegionGain({ volume: 0.5, normalize: true }, 4.0)).toBe(2.0);
		expect(resolveAudioRegionGain({ volume: 1, normalize: false }, 4.5)).toBe(1);
		expect(resolveAudioRegionGain({ volume: 1, normalize: true }, 50)).toBeCloseTo(
			AUDIO_NORMALIZE_MAX_GAIN,
			4,
		);

		expect(
			resolveSourceTrackGain({ mic: { volume: 1, normalize: true } }, "mic", 6.2),
		).toBeCloseTo(6.2, 4);
		expect(resolveSourceTrackGain({ mic: { volume: 1, normalize: false } }, "mic", 6.2)).toBe(
			1,
		);
	});
});
