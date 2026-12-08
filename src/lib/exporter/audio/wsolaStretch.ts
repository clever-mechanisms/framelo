/** Copies `length` samples from `startSample` of every channel to the start of `target`. */
function copyChannelRange(
	source: AudioBuffer,
	target: AudioBuffer,
	startSample: number,
	length: number,
): void {
	for (let c = 0; c < source.numberOfChannels; c++) {
		target.copyToChannel(
			source.getChannelData(c).subarray(startSample, startSample + length),
			c,
		);
	}
}

/** The WSOLA work buffers and geometry of one `stretchAudioBuffer` call. */
interface WsolaWork {
	inDataByChannel: Float32Array[];
	workOutDataByChannel: Float32Array[];
	window: Float32Array;
	channels: number;
	windowSize: number;
	hopOut: number;
	searchRange: number;
	workStartIn: number;
	workEndIn: number;
	workOutSamples: number;
}

function createHannWindow(windowSize: number): Float32Array {
	const window = new Float32Array(windowSize);
	for (let i = 0; i < windowSize; i++) {
		window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (windowSize - 1)));
	}
	return window;
}

/** Overlap-adds the windowed input at `inOffset` to the work output at `outOffset`. */
function addWsolaWindow(work: WsolaWork, inOffset: number, outOffset: number): void {
	const { inDataByChannel, workOutDataByChannel, window, channels } = work;
	for (let i = 0; i < work.windowSize; i++) {
		if (inOffset + i < work.workEndIn && outOffset + i < work.workOutSamples) {
			for (let c = 0; c < channels; c++) {
				workOutDataByChannel[c][outOffset + i] +=
					inDataByChannel[c][inOffset + i] * window[i];
			}
		}
	}
}

/** The input offset near `inOffset` whose start best matches the output tail at `outOffset`. */
function findBestWsolaOffset(work: WsolaWork, inOffset: number, outOffset: number): number {
	const minSearch = Math.max(work.workStartIn, inOffset - work.searchRange);
	const maxSearch = Math.min(work.workEndIn - work.windowSize, inOffset + work.searchRange);
	if (maxSearch > minSearch) {
		let maxCorr = -Infinity;
		let bestDelta = 0;

		for (let testOffset = minSearch; testOffset <= maxSearch; testOffset += 4) {
			const corr = wsolaCorrelation(work, testOffset, outOffset);
			if (corr > maxCorr) {
				maxCorr = corr;
				bestDelta = testOffset - inOffset;
			}
		}
		return inOffset + bestDelta;
	}
	return inOffset;
}

/** Correlation of the input at `testOffset` with the work output at `outOffset` (every 4th sample). */
function wsolaCorrelation(work: WsolaWork, testOffset: number, outOffset: number): number {
	const { inDataByChannel, workOutDataByChannel, channels } = work;
	let corr = 0;
	for (let i = 0; i < work.hopOut; i += 4) {
		if (outOffset + i < work.workOutSamples && testOffset + i < work.workEndIn) {
			for (let c = 0; c < channels; c++) {
				corr += workOutDataByChannel[c][outOffset + i] * inDataByChannel[c][testOffset + i];
			}
		}
	}
	return corr;
}

/** Copies `outSamples` samples from `paddingOutStart` of the work buffer into `outBuffer`. */
function copyStableMiddle(
	workOutBuffer: AudioBuffer,
	outBuffer: AudioBuffer,
	channels: number,
	paddingOutStart: number,
	outSamples: number,
	workOutSamples: number,
): void {
	for (let c = 0; c < channels; c++) {
		const finalData = outBuffer.getChannelData(c);
		const tempData = workOutBuffer.getChannelData(c);
		for (let i = 0; i < outSamples; i++) {
			const srcIdx = paddingOutStart + i;
			if (srcIdx < workOutSamples) {
				finalData[i] = tempData[srcIdx];
			}
		}
	}
}

/**
 * The `sourceDurationSec` of `originalBuffer` from `sourceOffsetSec`, played at `speed` into
 * `audibleDurationSec` without changing its pitch (WSOLA). Speed 1 copies the samples.
 */
export function stretchAudioBuffer(
	originalBuffer: AudioBuffer,
	speed: number,
	sourceOffsetSec: number,
	sourceDurationSec: number,
	audibleDurationSec: number,
	ctx: BaseAudioContext,
): AudioBuffer {
	const sampleRate = originalBuffer.sampleRate;
	const channels = originalBuffer.numberOfChannels;

	const startSample = Math.max(0, Math.floor(sourceOffsetSec * sampleRate));
	const sourceSamples = Math.floor(sourceDurationSec * sampleRate);
	const endSample = Math.min(originalBuffer.length, startSample + sourceSamples);

	const outSamples = Math.floor(audibleDurationSec * sampleRate);
	if (outSamples <= 0 || startSample >= originalBuffer.length) {
		return ctx.createBuffer(channels, 1, sampleRate);
	}

	const outBuffer = ctx.createBuffer(channels, outSamples, sampleRate);

	if (Math.abs(speed - 1) < 0.001) {
		const copyLength = Math.min(endSample - startSample, outSamples);
		if (copyLength > 0) {
			copyChannelRange(originalBuffer, outBuffer, startSample, copyLength);
		}
		return outBuffer;
	}

	// WSOLA uses windowing which causes fade-in at the start and fade-out at the end.
	// To avoid clicks at chunk boundaries, we render with 100ms of padding and trim it.
	const paddingSec = 0.1;
	const paddingOutSamples = Math.floor(sampleRate * paddingSec);
	const paddingInSamples = Math.floor(paddingOutSamples * speed);

	const workStartIn = Math.max(0, startSample - paddingInSamples);
	const workEndIn = Math.min(originalBuffer.length, endSample + paddingInSamples);

	const actualPaddingInStart = startSample - workStartIn;
	// We expect the output offset for the requested start to be roughly:
	const actualPaddingOutStart = Math.floor(actualPaddingInStart / speed);

	const windowSize = Math.floor(sampleRate * 0.04);
	const hopOut = Math.floor(windowSize * 0.5);
	const hopIn = Math.floor(hopOut * speed);
	const searchRange = Math.floor(sampleRate * 0.015);

	const workOutSamples = Math.floor((workEndIn - workStartIn) / speed) + windowSize * 2;
	const workOutBuffer = ctx.createBuffer(channels, workOutSamples, sampleRate);

	const inDataByChannel = Array.from({ length: channels }, (_, c) =>
		originalBuffer.getChannelData(c),
	);
	const workOutDataByChannel = Array.from({ length: channels }, (_, c) =>
		workOutBuffer.getChannelData(c),
	);

	const wsola: WsolaWork = {
		inDataByChannel,
		workOutDataByChannel,
		window: createHannWindow(windowSize),
		channels,
		windowSize,
		hopOut,
		searchRange,
		workStartIn,
		workEndIn,
		workOutSamples,
	};

	let inOffset = workStartIn;
	let outOffset = 0;

	// Initial window
	addWsolaWindow(wsola, inOffset, outOffset);

	outOffset += hopOut;
	inOffset += hopIn;

	while (outOffset + windowSize < workOutSamples && inOffset + windowSize < workEndIn) {
		addWsolaWindow(wsola, findBestWsolaOffset(wsola, inOffset, outOffset), outOffset);

		outOffset += hopOut;
		inOffset += hopIn;
	}

	// Transfer the stable middle portion to the final buffer
	copyStableMiddle(
		workOutBuffer,
		outBuffer,
		channels,
		actualPaddingOutStart,
		outSamples,
		workOutSamples,
	);

	return outBuffer;
}
