import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	idleMicWaveformBars,
	MIC_WAVEFORM_BAR_MS,
	MIC_WAVEFORM_HEIGHT,
	MIC_WAVEFORM_WIDTH,
	type MicWaveformBar,
	MicWaveformHistory,
	MicWaveformSession,
	micBarHeight,
	micLevelFromRms,
	micLevelMeterBars,
	micWaveformTone,
	readMicLevel,
	releaseMicMeterLevel,
	sameMicWaveformBars,
} from "./micWaveformSession";

describe("mic waveform levels", () => {
	it("maps RMS on a dB scale: room noise stays low, speech fills most of a bar", () => {
		expect(micLevelFromRms(0)).toBe(0);
		expect(micLevelFromRms(10 ** (-70 / 20))).toBe(0);
		expect(micLevelFromRms(10 ** (-50 / 20))).toBeCloseTo(0, 5);
		expect(micLevelFromRms(10 ** (-31 / 20))).toBeCloseTo(0.5, 3);
		expect(micLevelFromRms(10 ** (-12 / 20))).toBeCloseTo(1, 5);
		expect(micLevelFromRms(1)).toBe(1);
	});

	it("reads NaN and negative RMS as silence", () => {
		expect(micLevelFromRms(Number.NaN)).toBe(0);
		expect(micLevelFromRms(-1)).toBe(0);
	});

	it("reads RMS and the sample peak", () => {
		const reading = readMicLevel(Float32Array.from([0.5, -0.5, 0.5, -0.5]));
		expect(reading.peak).toBe(0.5);
		expect(reading.level).toBeCloseTo(micLevelFromRms(0.5), 5);
		expect(readMicLevel(new Float32Array(0))).toEqual({ level: 0, peak: 0 });
	});

	it("tints near-clipping peaks warning and clipped ones danger", () => {
		expect(micWaveformTone(0.5)).toBe("accent");
		expect(micWaveformTone(0.8)).toBe("warning");
		expect(micWaveformTone(1)).toBe("danger");
	});

	it("keeps a silent bar a round dot and a full one the canvas height, in whole px", () => {
		expect(micBarHeight(0)).toBe(2);
		expect(micBarHeight(0.03)).toBe(2);
		expect(micBarHeight(0.5)).toBe(9);
		expect(micBarHeight(1)).toBe(MIC_WAVEFORM_HEIGHT);
		expect(micBarHeight(5)).toBe(MIC_WAVEFORM_HEIGHT);
	});
});

describe("MicWaveformHistory", () => {
	const quiet = { level: 0, peak: 0 };
	const loud = { level: 1, peak: 0.5 };

	it("shows a flat row of dots while paused", () => {
		const bars = idleMicWaveformBars();
		expect(bars).toHaveLength(8);
		expect(bars.every((bar) => bar.height === 2 && bar.tone === "idle")).toBe(true);
		expect(bars[0].x).toBe(0);
		expect(bars[bars.length - 1].x + 2).toBe(MIC_WAVEFORM_WIDTH);
	});

	it("puts the newest slice at the right edge and steps older ones left", () => {
		const history = new MicWaveformHistory();
		history.add(loud, 0);
		let bars = history.bars();
		expect(bars.map((bar) => bar.height)).toEqual([2, 2, 2, 2, 2, 2, 2, 16]);
		history.add({ level: 0.5, peak: 0.995 }, MIC_WAVEFORM_BAR_MS);
		bars = history.bars();
		expect(bars.map((bar) => bar.height)).toEqual([2, 2, 2, 2, 2, 2, 16, 9]);
		expect(bars[7].tone).toBe("danger");
		expect(bars[6].tone).toBe("accent");
		for (let index = 0; index < 8; index++)
			history.add(quiet, MIC_WAVEFORM_BAR_MS * (2 + index));
		expect(history.bars().every((bar) => bar.height === 2)).toBe(true);
	});

	it("fades the oldest bars at the left edge", () => {
		const history = new MicWaveformHistory();
		history.add(loud, 0);
		const alphas = history.bars().map((bar) => bar.alpha);
		expect(alphas[0]).toBeLessThan(alphas[1]);
		expect(alphas[1]).toBeLessThan(1);
		expect(alphas.slice(2).every((alpha) => alpha === 1)).toBe(true);
	});

	it("fills slices skipped while timers did not run with silence", () => {
		const history = new MicWaveformHistory();
		history.add(loud, 0);
		history.add(loud, MIC_WAVEFORM_BAR_MS * 3);
		expect(
			history
				.bars()
				.map((bar) => bar.height)
				.slice(4),
		).toEqual([16, 2, 2, 16]);
	});

	it("tells when a frame would look the same", () => {
		const history = new MicWaveformHistory();
		history.add(quiet, 0);
		const first = history.bars();
		history.add({ level: 0.02, peak: 0.01 }, MIC_WAVEFORM_BAR_MS);
		expect(sameMicWaveformBars(first, history.bars())).toBe(true);
		history.add(loud, MIC_WAVEFORM_BAR_MS * 2);
		expect(sameMicWaveformBars(first, history.bars())).toBe(false);
		expect(sameMicWaveformBars(null, first)).toBe(false);
	});
});

describe("reduced-motion meter", () => {
	it("lights bars from the left in fixed slots", () => {
		const idle = idleMicWaveformBars();
		const bars = micLevelMeterBars(0.5, "warning");
		expect(bars.map((bar) => bar.x)).toEqual(idle.map((bar) => bar.x));
		expect(bars.map((bar) => bar.tone)).toEqual([
			"warning",
			"warning",
			"warning",
			"warning",
			"idle",
			"idle",
			"idle",
			"idle",
		]);
		expect(bars[3].height).toBeGreaterThan(bars[0].height);
	});

	it("jumps up at once and falls back slowly", () => {
		expect(releaseMicMeterLevel(0.2, 0.8, 100)).toBe(0.8);
		expect(releaseMicMeterLevel(0.8, 0, 100)).toBeCloseTo(0.65, 5);
	});
});

interface FakeMicrophone {
	track: EventTarget & { stop: ReturnType<typeof vi.fn> };
	close: ReturnType<typeof vi.fn>;
	getUserMedia: ReturnType<typeof vi.fn>;
	resolveStream: () => void;
}

const signal = { value: 0.25 };

function installFakeMicrophone({
	accessStatus = "granted",
	fail = false,
	deferred = false,
}: {
	accessStatus?: string;
	fail?: boolean;
	deferred?: boolean;
} = {}): FakeMicrophone {
	const track = Object.assign(new EventTarget(), { stop: vi.fn() });
	const stream = {
		getTracks: () => [track],
		getAudioTracks: () => [track],
	};
	const close = vi.fn(async () => undefined);
	let resolveStream = () => {};
	const getUserMedia = vi.fn(() => {
		if (fail) return Promise.reject(new DOMException("No device", "OverconstrainedError"));
		if (!deferred) return Promise.resolve(stream);
		return new Promise((resolve) => {
			resolveStream = () => resolve(stream);
		});
	});
	class FakeAudioContext {
		state = "running";
		close = close;
		createAnalyser() {
			return {
				fftSize: 0,
				smoothingTimeConstant: 0,
				getFloatTimeDomainData: (samples: Float32Array) => samples.fill(signal.value),
			};
		}
		createMediaStreamSource() {
			return { connect: vi.fn() };
		}
	}
	vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
	vi.stubGlobal("AudioContext", FakeAudioContext);
	vi.stubGlobal("window", {
		electronAPI: {
			getMediaAccessStatus: vi.fn(async () => ({ success: true, status: accessStatus })),
		},
	});
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
		setTimeout(() => callback(performance.now()), 16),
	);
	vi.stubGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
	return { track, close, getUserMedia, resolveStream: () => resolveStream() };
}

function startSession(reducedMotion = false) {
	const frames: MicWaveformBar[][] = [];
	const onUnavailable = vi.fn();
	const session = new MicWaveformSession({
		deviceId: "mic-2",
		reducedMotion,
		render: (bars) => frames.push(bars),
		onUnavailable,
	});
	const started = session.start();
	return { session, frames, onUnavailable, started };
}

describe("MicWaveformSession", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		signal.value = 0.25;
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("opens the recording's device raw and draws at most 8 frames a second", async () => {
		const mic = installFakeMicrophone();
		const { session, frames, started } = startSession();
		await started;
		expect(mic.getUserMedia).toHaveBeenCalledWith({
			audio: {
				echoCancellation: false,
				noiseSuppression: false,
				autoGainControl: false,
				latency: 0.1,
				deviceId: { exact: "mic-2" },
			},
			video: false,
		});
		// A steady tone: each slice steps the row until it is full, then nothing changes.
		await vi.advanceTimersByTimeAsync(2000);
		expect(frames.length).toBe(8);
		expect(frames[frames.length - 1].every((bar) => bar.height > 2)).toBe(true);
		signal.value = 0.0001;
		await vi.advanceTimersByTimeAsync(1100);
		expect(frames.length).toBe(16);
		expect(frames[frames.length - 1].every((bar) => bar.height === 2)).toBe(true);
		// Silence draws nothing.
		await vi.advanceTimersByTimeAsync(2000);
		expect(frames.length).toBe(16);
		session.stop();
	});

	it("releases the stream and AudioContext on stop and draws no more", async () => {
		const mic = installFakeMicrophone();
		const { session, frames, started } = startSession();
		await started;
		await vi.advanceTimersByTimeAsync(200);
		session.stop();
		expect(mic.track.stop).toHaveBeenCalledTimes(1);
		expect(mic.close).toHaveBeenCalledTimes(1);
		const drawn = frames.length;
		await vi.advanceTimersByTimeAsync(500);
		expect(frames.length).toBe(drawn);
	});

	it("releases a stream that opens after it was stopped (pause or unmount while opening)", async () => {
		const mic = installFakeMicrophone({ deferred: true });
		const { session, frames, onUnavailable, started } = startSession();
		await vi.advanceTimersByTimeAsync(0);
		session.stop();
		mic.resolveStream();
		await started;
		expect(mic.track.stop).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(500);
		expect(frames).toHaveLength(0);
		expect(onUnavailable).not.toHaveBeenCalled();
	});

	it("never prompts: without microphone access it falls back to the icon", async () => {
		const mic = installFakeMicrophone({ accessStatus: "denied" });
		const { onUnavailable, started } = startSession();
		await started;
		expect(mic.getUserMedia).not.toHaveBeenCalled();
		expect(onUnavailable).toHaveBeenCalledTimes(1);
	});

	it("falls back to the icon when the device is missing", async () => {
		const mic = installFakeMicrophone({ fail: true });
		const { onUnavailable, started } = startSession();
		vi.spyOn(console, "warn").mockImplementation(() => undefined);
		await started;
		expect(mic.getUserMedia).toHaveBeenCalledTimes(1);
		expect(onUnavailable).toHaveBeenCalledTimes(1);
	});

	it("lets go and falls back when the device is unplugged", async () => {
		const mic = installFakeMicrophone();
		const { onUnavailable, started } = startSession();
		await started;
		mic.track.dispatchEvent(new Event("ended"));
		expect(mic.track.stop).toHaveBeenCalledTimes(1);
		expect(mic.close).toHaveBeenCalledTimes(1);
		expect(onUnavailable).toHaveBeenCalledTimes(1);
	});

	it("with reduced motion updates a fixed meter only when it changes", async () => {
		installFakeMicrophone();
		const { session, frames, started } = startSession(true);
		await started;
		await vi.advanceTimersByTimeAsync(1000);
		expect(frames.length).toBe(1);
		const [meter] = frames;
		expect(meter.map((bar) => bar.x)).toEqual(idleMicWaveformBars().map((bar) => bar.x));
		expect(meter[0].tone).toBe("accent");
		signal.value = 0;
		await vi.advanceTimersByTimeAsync(1000);
		expect(frames.length).toBeGreaterThan(1);
		expect(frames[frames.length - 1].every((bar) => bar.tone === "idle")).toBe(true);
		session.stop();
	});
});
