/**
 * Splits `length` values into `count` blocks and returns each block's largest `valueAt`. A block
 * covers at least one value, so more blocks than values repeat the last one.
 */
function maxPerBlock(
	length: number,
	count: number,
	valueAt: (index: number) => number,
): Float32Array {
	const result = new Float32Array(count);
	if (length === 0) return result;
	const blockSize = length / count;
	for (let i = 0; i < count; i++) {
		const start = Math.min(length - 1, Math.floor(i * blockSize));
		const end = Math.max(start + 1, Math.min(length, Math.floor((i + 1) * blockSize)));
		let max = 0;
		for (let j = start; j < end; j++) max = Math.max(max, valueAt(j));
		result[i] = max;
	}
	return result;
}

/** Reduces fine-grained peaks to `count` bins, taking each bin's maximum. */
export function reducePeaks(source: Float32Array, count: number): Float32Array {
	return maxPerBlock(source.length, count, (index) => source[index]);
}

/** `count` peaks of decoded audio: each bin's loudest sample over all channels. */
export function computeChannelPeaks(channels: Float32Array[], count: number): Float32Array {
	const length = channels[0]?.length ?? 0;
	return maxPerBlock(length, Math.max(0, count), (index) => {
		let max = 0;
		for (const channel of channels) max = Math.max(max, Math.abs(channel[index]));
		return max;
	});
}
