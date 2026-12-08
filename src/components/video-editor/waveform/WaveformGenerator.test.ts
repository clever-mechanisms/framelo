import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const workers = vi.hoisted(() => ({
	instances: [] as FakeWorker[],
	rejectTransfer: false,
}));

class FakeWorker {
	private listeners = new Map<string, ((event: unknown) => void)[]>();
	posted: { message: { requestId: number; channels: Float32Array[] }; transfer: unknown[] }[] =
		[];
	constructor() {
		workers.instances.push(this);
	}
	addEventListener(type: string, listener: (event: unknown) => void) {
		this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
	}
	postMessage(message: { requestId: number; channels: Float32Array[] }, transfer: unknown[]) {
		// Simulate a runtime that refuses to detach AudioBuffer-owned channel storage.
		if (workers.rejectTransfer && message.channels[0] === channelData[0]) {
			throw new Error("DataCloneError");
		}
		this.posted.push({ message, transfer });
		const peaks = new Float32Array([0.25, 0.5]);
		queueMicrotask(() => {
			for (const listener of this.listeners.get("message") ?? []) {
				listener({ data: { requestId: message.requestId, peaks } });
			}
		});
	}
	terminate() {}
}

vi.mock("./waveform.worker?worker", () => ({ default: FakeWorker }));

const decodeRates: number[] = [];
const channelData = [new Float32Array([0.1, -0.2, 0.3]), new Float32Array([0.4, 0.5, -0.6])];

beforeEach(() => {
	workers.instances = [];
	workers.rejectTransfer = false;
	decodeRates.length = 0;
	vi.stubGlobal("fetch", async () => ({
		ok: true,
		arrayBuffer: async () => new ArrayBuffer(8),
	}));
	vi.stubGlobal("window", {
		OfflineAudioContext: class {
			constructor(private readonly options: { sampleRate: number }) {}
			async decodeAudioData() {
				decodeRates.push(this.options.sampleRate);
				return {
					duration: 2,
					length: 3,
					numberOfChannels: channelData.length,
					getChannelData: (index: number) => channelData[index],
				};
			}
		},
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("WaveformGenerator", () => {
	it("creates no worker or audio context until peaks are requested", async () => {
		const { WaveformGenerator } = await import("./WaveformGenerator");
		new WaveformGenerator();
		expect(workers.instances).toHaveLength(0);
		expect(decodeRates).toHaveLength(0);
	});

	it("decodes at the low waveform rate and transfers the decoded channels", async () => {
		const { WaveformGenerator, WAVEFORM_DECODE_SAMPLE_RATE } = await import(
			"./WaveformGenerator"
		);
		const generator = new WaveformGenerator();
		const result = await generator.generate("file:///a.wav", 2);

		expect(decodeRates).toEqual([WAVEFORM_DECODE_SAMPLE_RATE]);
		expect(workers.instances).toHaveLength(1);
		const [{ message, transfer }] = workers.instances[0].posted;
		expect(message.channels).toEqual(channelData);
		expect(message.channels[0]).toBe(channelData[0]);
		expect(transfer).toEqual(channelData.map((channel) => channel.buffer));
		expect(result.durationMs).toBe(2000);
		expect(Array.from(result.peaks)).toEqual([0.5, 1]);

		await generator.generate("file:///b.wav", 2);
		expect(workers.instances).toHaveLength(1);
	});

	it("falls back to copies when the decoded channels cannot be transferred", async () => {
		workers.rejectTransfer = true;
		const { WaveformGenerator } = await import("./WaveformGenerator");
		const result = await new WaveformGenerator().generate("file:///c.wav", 2);

		const [{ message }] = workers.instances[0].posted;
		expect(message.channels[0]).not.toBe(channelData[0]);
		expect(message.channels).toEqual(channelData);
		expect(result.peaks).toHaveLength(2);
	});

	it("uses main-process peaks for local files instead of fetching and decoding them", async () => {
		const fetchSpy = vi.fn();
		vi.stubGlobal("fetch", fetchSpy);
		const getAudioWaveformPeaks = vi.fn(async () => ({
			success: true as const,
			peaks: new Float32Array([0.1, 0.4, 0.2, 0.8]),
			durationMs: 4,
		}));
		vi.stubGlobal("window", { electronAPI: { getAudioWaveformPeaks } });
		const { WaveformGenerator } = await import("./WaveformGenerator");

		const result = await new WaveformGenerator().generate(
			"http://127.0.0.1:4100/video?path=%2Frec%2Frecording-1.mp4",
			2,
		);

		expect(getAudioWaveformPeaks).toHaveBeenCalledWith("/rec/recording-1.mp4");
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(workers.instances).toHaveLength(0);
		expect(result.durationMs).toBe(4);
		expect(Array.from(result.peaks)).toEqual([0.5, 1]);
	});

	it("reports a file without audio as having no peaks", async () => {
		vi.stubGlobal("window", {
			electronAPI: {
				getAudioWaveformPeaks: async () => ({ success: true, peaks: null, durationMs: 0 }),
			},
		});
		const { WaveformGenerator } = await import("./WaveformGenerator");
		await expect(new WaveformGenerator().generate("file:///silent.mp4", 2)).rejects.toThrow(
			"no audio",
		);
	});

	it("reduces fine peaks to the requested bins by maximum", async () => {
		const { reducePeaks } = await import("./peakBlocks");
		expect(Array.from(reducePeaks(new Float32Array([0.1, 0.3, 0.2, 0.9, 0.4]), 2))).toEqual([
			expect.closeTo(0.3),
			expect.closeTo(0.9),
		]);
		expect(Array.from(reducePeaks(new Float32Array([0.5]), 3))).toEqual([0.5, 0.5, 0.5]);
	});

	// The worker's reduction: workers are outside the renderer coverage, so it is checked here.
	it("takes each bin's loudest sample over every channel", async () => {
		const { computeChannelPeaks } = await import("./peakBlocks");
		const left = new Float32Array([0.1, -0.6, 0.2, 0.05]);
		const right = new Float32Array([-0.3, 0.2, 0.1, -0.8]);
		expect(Array.from(computeChannelPeaks([left, right], 2))).toEqual([
			expect.closeTo(0.6),
			expect.closeTo(0.8),
		]);
		expect(computeChannelPeaks([], 4)).toEqual(new Float32Array(4));
		expect(computeChannelPeaks([left], 0)).toHaveLength(0);
	});
});
