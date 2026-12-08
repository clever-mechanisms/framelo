import { afterEach, expect, it, vi } from "vitest";
import { useNormalizedAudioGains } from "./previewLoudnessCache";

const harness = vi.hoisted(() => ({ rerender: vi.fn() }));
vi.mock("react", () => ({
	useEffect: (effect: () => void) => effect(),
	useMemo: (factory: () => unknown) => factory(),
	useState: () => [0, harness.rerender],
}));
vi.mock("@/lib/exporter/localMediaSource", () => ({
	resolveMediaElementSource: async (path: string) => ({ src: `file://${path}`, revoke: vi.fn() }),
}));
vi.mock("@/lib/exporter/audioProcessorShared", () => ({
	measureAudioBufferLoudness: () => ({
		activeRmsDbfs: -34,
		peakLinear: 0.1,
		makeupGain: 7.94,
		isSilent: false,
	}),
}));

afterEach(() => {
	vi.unstubAllGlobals();
	harness.rerender.mockClear();
});

function stubAudioDecoding(fetch: ReturnType<typeof vi.fn>) {
	vi.stubGlobal("fetch", fetch);
	vi.stubGlobal("window", {
		OfflineAudioContext: class {
			decodeAudioData = async () => ({});
		},
	});
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

it("retries a loudness analysis whose file could not be read, instead of caching unity gain", async () => {
	const fetch = vi
		.fn()
		.mockRejectedValueOnce(new TypeError("Failed to fetch"))
		.mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
	stubAudioDecoding(fetch);
	const requests = [{ key: "voice", path: "/audio/quiet-voice.wav", enabled: true }];

	expect(useNormalizedAudioGains(requests, 1)).toEqual({});
	await settle();
	expect(useNormalizedAudioGains(requests, 1)).toEqual({});
	await settle();

	expect(fetch).toHaveBeenCalledTimes(2);
	expect(useNormalizedAudioGains(requests, 1)).toEqual({ voice: 7.94 });
	expect(fetch).toHaveBeenCalledTimes(2);
});

it("runs one analysis for requests that arrive while it is in flight", async () => {
	const fetch = vi
		.fn()
		.mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
	stubAudioDecoding(fetch);
	const requests = [{ key: "music", path: "/audio/music.wav", enabled: true }];

	useNormalizedAudioGains(requests, 1);
	useNormalizedAudioGains(requests, 1);
	await settle();

	expect(fetch).toHaveBeenCalledTimes(1);
	expect(useNormalizedAudioGains(requests, 1)).toEqual({ music: 7.94 });
});
