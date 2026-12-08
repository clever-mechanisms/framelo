import { afterEach, describe, expect, it, vi } from "vitest";
import { didSourceTimelineJump, useAudioPreviewSync } from "./useAudioPreviewSync";

const harness = vi.hoisted(() => ({
	effects: [] as (() => void | (() => void))[],
	refs: [] as { current: unknown }[],
	index: 0,
	loaded: vi.fn(),
}));
vi.mock("react", () => ({
	useCallback: (callback: unknown) => callback,
	useMemo: (factory: () => unknown) => factory(),
	useEffect: (effect: () => void) => harness.effects.push(effect),
	useRef: (value: unknown) => {
		const index = harness.index++;
		harness.refs[index] ??= { current: value };
		return harness.refs[index];
	},
	useState: () => [0, harness.loaded],
}));
vi.mock("@/lib/exporter/localMediaSource", () => ({
	resolveMediaElementSource: async () => ({ src: "file:///audio.wav", revoke: vi.fn() }),
}));
vi.mock("../videoPlayback/playbackRate", () => ({
	supportsPreviewPlaybackRate: (rate: number) => rate <= 16,
}));

afterEach(() => {
	vi.unstubAllGlobals();
	harness.effects = [];
	harness.refs = [];
	harness.index = 0;
	harness.loaded.mockClear();
});

describe("source preview playback ownership", () => {
	it.each([
		{
			name: "sub-second offset",
			muted: false,
			playing: true,
			rate: 1,
			time: 0.5,
			delay: 0,
			plays: true,
		},
		{
			name: "playing clip",
			muted: false,
			playing: true,
			rate: 1,
			time: 1,
			delay: 0,
			plays: true,
		},
		{
			name: "source seek pending",
			muted: false,
			playing: true,
			rate: 1,
			time: 1,
			delay: 0,
			seeking: true,
			wasPlaying: true,
			plays: false,
		},
		{
			name: "gap or muted clip",
			muted: true,
			playing: true,
			rate: 1,
			time: 1,
			delay: 0,
			plays: false,
		},
		{
			name: "paused clip",
			muted: false,
			playing: false,
			rate: 1,
			time: 1,
			delay: 0,
			plays: false,
		},
		{
			name: "unsupported rate",
			muted: false,
			playing: true,
			rate: 20,
			time: 1,
			delay: 0,
			plays: false,
		},
		{
			name: "before audio start",
			muted: false,
			playing: true,
			rate: 1,
			time: 0,
			delay: 1000,
			plays: false,
		},
		{
			name: "media end",
			muted: false,
			playing: true,
			rate: 1,
			time: 10,
			delay: 0,
			plays: false,
		},
	])("checks $name after a late source load", async ({
		muted,
		playing,
		rate,
		time,
		delay,
		plays,
		seeking,
		wasPlaying,
	}) => {
		const seekedListeners = new Set<() => void>();
		const audio = {
			src: "",
			dataset: {},
			duration: 10,
			currentTime: 0,
			playbackRate: 1,
			paused: true,
			seeking: seeking ?? false,
			volume: 1,
			load: vi.fn(),
			pause: vi.fn(() => {
				audio.paused = true;
			}),
			play: vi.fn().mockImplementation(() => {
				audio.paused = false;
				return Promise.resolve();
			}),
			addEventListener: vi.fn((event: string, listener: () => void) => {
				if (event === "seeked") seekedListeners.add(listener);
			}),
			removeEventListener: vi.fn((event: string, listener: () => void) => {
				if (event === "seeked") seekedListeners.delete(listener);
			}),
		};
		vi.stubGlobal("Audio", function () {
			return audio;
		});
		// Execute mocked effects explicitly so the asynchronous load can finish between syncs.
		const params = {
			audioRegions: [],
			previewVolume: 1,
			isPlaying: playing,
			currentTime: time,
			timelineTime: time,
			duration: 10,
			sourcePlaybackRate: rate,
			previewSourceAudioFallbackPaths: ["/audio.system.wav"],
			sourceAudioFallbackStartDelayMsByPath: { "/audio.system.wav": delay },
			sourceAudioResourceVersion: 0,
			isCurrentClipMuted: muted,
			getSourceTrackPreviewGain: () => 1,
			onSourceFallbackLoadError: vi.fn(),
		};
		useAudioPreviewSync(params);
		for (const effect of harness.effects) effect();
		await Promise.resolve();
		expect(harness.loaded).toHaveBeenCalledOnce();
		expect(audio.play).not.toHaveBeenCalled();
		if (wasPlaying) audio.paused = false;
		const cleanup = harness.effects.at(-1)?.();
		await Promise.resolve();
		expect(audio.play).toHaveBeenCalledTimes(plays ? 1 : 0);
		if (wasPlaying) expect(audio.paused).toBe(false);
		if (seeking) {
			audio.seeking = false;
			for (const listener of seekedListeners) listener();
			await Promise.resolve();
			expect(audio.play).toHaveBeenCalledTimes(wasPlaying ? 0 : 1);
			if (typeof cleanup === "function") cleanup();
			expect(seekedListeners.size).toBe(0);
		}
		if (plays) {
			expect(audio.currentTime).toBeCloseTo(time - delay / 1000);
			harness.effects.at(-1)?.();
			await Promise.resolve();
			expect(audio.play).toHaveBeenCalledOnce();
		}
	});
});

describe("pending source seeks", () => {
	it.each([
		50, 30,
	])("keeps the final paused target %s after rapid scrubbing", async (finalTime) => {
		let position = 0;
		const seeks: number[] = [];
		const listeners = new Set<() => void>();
		const audio = {
			src: "",
			dataset: {},
			duration: 120,
			playbackRate: 1,
			paused: true,
			seeking: false,
			volume: 1,
			get currentTime() {
				return position;
			},
			set currentTime(time: number) {
				position = time;
				seeks.push(time);
				this.seeking = true;
			},
			load: vi.fn(),
			pause: vi.fn(),
			play: vi.fn().mockResolvedValue(undefined),
			addEventListener: (event: string, listener: () => void) => {
				if (event === "seeked") listeners.add(listener);
			},
			removeEventListener: (event: string, listener: () => void) => {
				if (event === "seeked") listeners.delete(listener);
			},
		};
		vi.stubGlobal("Audio", function () {
			return audio;
		});
		const params = {
			audioRegions: [],
			previewVolume: 1,
			isPlaying: false,
			currentTime: 0,
			timelineTime: 0,
			duration: 120,
			sourcePlaybackRate: 1,
			previewSourceAudioFallbackPaths: ["/audio.system.wav"],
			sourceAudioFallbackStartDelayMsByPath: { "/audio.system.wav": 0 },
			sourceAudioResourceVersion: 0,
			isCurrentClipMuted: false,
			getSourceTrackPreviewGain: () => 1,
			onSourceFallbackLoadError: vi.fn(),
		};
		useAudioPreviewSync(params);
		for (const effect of harness.effects) effect();
		await Promise.resolve();

		let cleanup: void | (() => void);
		const render = (time: number) => {
			cleanup?.();
			harness.effects = [];
			harness.index = 0;
			useAudioPreviewSync({ ...params, currentTime: time, timelineTime: time });
			cleanup = harness.effects.at(-1)?.();
		};
		const completeSeek = () => {
			audio.seeking = false;
			for (const listener of listeners) listener();
		};
		render(30);
		render(40);
		render(finalTime);
		expect(seeks).toEqual([30]);
		expect(listeners.size).toBe(1);
		completeSeek();
		expect(audio.currentTime).toBe(finalTime);
		expect(seeks).toEqual(finalTime === 30 ? [30] : [30, 50]);
		completeSeek();
		expect(audio.seeking).toBe(false);
		expect(audio.play).not.toHaveBeenCalled();

		// A queued event from an obsolete effect must not apply its stale target.
		render(60);
		const staleListener = [...listeners][0];
		render(70);
		audio.seeking = false;
		staleListener();
		expect(audio.currentTime).toBe(60);
		completeSeek();
		expect(audio.currentTime).toBe(70);
		cleanup?.();
		expect(listeners.size).toBe(0);
	});
});

describe("didSourceTimelineJump", () => {
	it("treats fast-clip playback progress as continuous", () => {
		expect(
			didSourceTimelineJump({
				previous: { source: 10, timeline: 5 },
				sourceTime: 10.8,
				timelineTime: 5.05,
				sourcePlaybackRate: 16,
			}),
		).toBe(false);
	});

	it("detects seeks and cuts", () => {
		expect(
			didSourceTimelineJump({
				previous: null,
				sourceTime: 1,
				timelineTime: 1,
				sourcePlaybackRate: 1,
			}),
		).toBe(true);
		expect(
			didSourceTimelineJump({
				previous: { source: 1, timeline: 1 },
				sourceTime: 3,
				timelineTime: 3,
				sourcePlaybackRate: 1,
			}),
		).toBe(true);
		expect(
			didSourceTimelineJump({
				previous: { source: 1, timeline: 1 },
				sourceTime: 6,
				timelineTime: 1.016,
				sourcePlaybackRate: 1,
			}),
		).toBe(true);
	});
});

describe("user audio fade envelope in preview", () => {
	it("applies fade-in and fade-out ramps smoothly during playback and scrubbing", () => {
		const audio = {
			src: "",
			dataset: {},
			duration: 10,
			currentTime: 0,
			playbackRate: 1,
			paused: true,
			seeking: false,
			volume: 1,
			load: vi.fn(),
			pause: vi.fn(() => {
				audio.paused = true;
			}),
			play: vi.fn().mockImplementation(() => {
				audio.paused = false;
				return Promise.resolve();
			}),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		};
		vi.stubGlobal("Audio", function () {
			return audio;
		});

		const baseParams = {
			audioRegions: [
				{
					id: "bg",
					startMs: 1000,
					endMs: 5000,
					audioPath: "/bg.wav",
					volume: 0.8,
					normalize: false,
					fadeInMs: 1000,
					fadeOutMs: 1000,
				},
			],
			previewVolume: 1,
			isPlaying: true,
			currentTime: 1.5,
			timelineTime: 1.5,
			duration: 10,
			sourcePlaybackRate: 1,
			previewSourceAudioFallbackPaths: [],
			sourceAudioFallbackStartDelayMsByPath: {},
			sourceAudioResourceVersion: 0,
			isCurrentClipMuted: false,
			getSourceTrackPreviewGain: () => 1,
			onSourceFallbackLoadError: vi.fn(),
		};

		const renderAt = (timelineTime: number, isPlaying = true) => {
			harness.effects = [];
			harness.index = 0;
			useAudioPreviewSync({
				...baseParams,
				currentTime: timelineTime,
				timelineTime,
				isPlaying,
			});
			for (const effect of harness.effects) effect();
		};

		// Midpoint of 1s fade-in (1.5s into timeline = 0.5s into clip) -> 0.5 * 0.8 = 0.4
		renderAt(1.5, true);
		expect(audio.volume).toBeCloseTo(0.4);

		// Sustain region (3.0s) -> full 0.8
		renderAt(3.0, true);
		expect(audio.volume).toBeCloseTo(0.8);

		// Scrubbing paused inside 1s fade-out (4.75s = 0.25s from end) -> 0.25 * 0.8 = 0.2
		renderAt(4.75, false);
		expect(audio.volume).toBeCloseTo(0.2);

		// A region stretched past its 3s file fades out where the file ends, as export does.
		audio.duration = 3;
		renderAt(3.5, true);
		expect(audio.volume).toBeCloseTo(0.4);
	});
});
