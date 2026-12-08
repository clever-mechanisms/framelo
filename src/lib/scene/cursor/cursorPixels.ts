// Pixel scans for cursor rasterization. Each editor load rasterizes ~40 cursor images
// at 512 px; testing every pixel of each took ~180 ms of renderer main-thread time.

/**
 * Bounds of the pixels with nonzero alpha in RGBA data (maxX < minX when there are
 * none). Rows are scanned inward from the top and bottom, then each remaining row
 * only up to the horizontal bounds found so far.
 */
export function findOpaqueBounds(data: Uint8ClampedArray, width: number, height: number) {
	let minY = 0;
	while (minY < height && !rowHasAlpha(data, width, minY)) minY += 1;
	if (minY === height) return { minX: width, minY: height, maxX: -1, maxY: -1 };
	let maxY = height - 1;
	while (maxY > minY && !rowHasAlpha(data, width, maxY)) maxY -= 1;

	let minX = width;
	let maxX = -1;
	for (let y = minY; y <= maxY; y += 1) {
		minX = firstOpaqueXBefore(data, width, y, minX);
		maxX = lastOpaqueXAfter(data, width, y, maxX);
	}
	return { minX, minY, maxX, maxY };
}

function alphaAt(data: Uint8ClampedArray, width: number, x: number, y: number) {
	return data[(y * width + x) * 4 + 3];
}

function rowHasAlpha(data: Uint8ClampedArray, width: number, y: number) {
	for (let x = 0; x < width; x += 1) if (alphaAt(data, width, x, y) !== 0) return true;
	return false;
}

/** The first opaque x in row `y` left of `limit`, or `limit` when there is none. */
function firstOpaqueXBefore(data: Uint8ClampedArray, width: number, y: number, limit: number) {
	for (let x = 0; x < limit; x += 1) if (alphaAt(data, width, x, y) !== 0) return x;
	return limit;
}

/** The last opaque x in row `y` right of `limit`, or `limit` when there is none. */
function lastOpaqueXAfter(data: Uint8ClampedArray, width: number, y: number, limit: number) {
	for (let x = width - 1; x > limit; x -= 1) if (alphaAt(data, width, x, y) !== 0) return x;
	return limit;
}

// Little-endian RGBA as 32-bit words: alpha is the high byte.
const ALPHA_MASK = 0xff000000;
const COLOUR_MASK = 0x00ffffff;

/** Inverts the colour of every pixel with nonzero alpha in place, keeping alpha. */
export function invertVisiblePixels(data: Uint8ClampedArray) {
	const pixels = new Uint32Array(data.buffer, data.byteOffset, data.byteLength >> 2);
	for (let index = 0; index < pixels.length; index += 1) {
		const pixel = pixels[index];
		if ((pixel & ALPHA_MASK) !== 0) pixels[index] = pixel ^ COLOUR_MASK;
	}
}
