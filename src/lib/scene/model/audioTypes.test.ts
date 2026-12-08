import { describe, expect, it } from "vitest";
import {
	AUDIO_FADE_MAX_MS,
	clampAudioFadeMs,
	computeAudioFadeEnvelope,
	resolveEffectiveAudioFadeMs,
} from "./audioTypes";

describe("audio fade helpers", () => {
	it("clamps fade durations into [0, AUDIO_FADE_MAX_MS]", () => {
		expect(clampAudioFadeMs(undefined)).toBe(0);
		expect(clampAudioFadeMs(Number.NaN)).toBe(0);
		expect(clampAudioFadeMs(-250)).toBe(0);
		expect(clampAudioFadeMs(750.4)).toBe(750);
		expect(clampAudioFadeMs(AUDIO_FADE_MAX_MS + 2000)).toBe(AUDIO_FADE_MAX_MS);
	});

	it("keeps non-overlapping fades intact and scales overlapping fades proportionally", () => {
		expect(resolveEffectiveAudioFadeMs(5000, 1000, 1500)).toEqual({
			fadeInMs: 1000,
			fadeOutMs: 1500,
		});

		// 3000 + 3000 > 4000 -> scaled to 2000 + 2000
		expect(resolveEffectiveAudioFadeMs(4000, 3000, 3000)).toEqual({
			fadeInMs: 2000,
			fadeOutMs: 2000,
		});

		// Asymmetric overlap: 4000 + 1000 = 5000 on a 2500ms clip -> 2000 + 500
		expect(resolveEffectiveAudioFadeMs(2500, 4000, 1000)).toEqual({
			fadeInMs: 2000,
			fadeOutMs: 500,
		});

		expect(resolveEffectiveAudioFadeMs(0, 1000, 1000)).toEqual({
			fadeInMs: 0,
			fadeOutMs: 0,
		});
	});

	it("computes smooth linear fade-in, sustain, and fade-out gain envelopes", () => {
		expect(computeAudioFadeEnvelope(0, 4000, 1000, 1000)).toBe(0);
		expect(computeAudioFadeEnvelope(500, 4000, 1000, 1000)).toBeCloseTo(0.5);
		expect(computeAudioFadeEnvelope(1000, 4000, 1000, 1000)).toBe(1);
		expect(computeAudioFadeEnvelope(2000, 4000, 1000, 1000)).toBe(1);
		expect(computeAudioFadeEnvelope(3500, 4000, 1000, 1000)).toBeCloseTo(0.5);
		expect(computeAudioFadeEnvelope(4000, 4000, 1000, 1000)).toBe(0);
	});

	it("crosses cleanly at full gain when fade-in and fade-out overlap", () => {
		expect(computeAudioFadeEnvelope(0, 3000, 2500, 2500)).toBe(0);
		expect(computeAudioFadeEnvelope(750, 3000, 2500, 2500)).toBeCloseTo(0.5);
		expect(computeAudioFadeEnvelope(1500, 3000, 2500, 2500)).toBeCloseTo(1);
		expect(computeAudioFadeEnvelope(2250, 3000, 2500, 2500)).toBeCloseTo(0.5);
		expect(computeAudioFadeEnvelope(3000, 3000, 2500, 2500)).toBe(0);
	});
});
