import { describe, expect, it } from "vitest";
import { findOpaqueBounds, invertVisiblePixels } from "./cursorPixels";

function bruteForceBounds(data: Uint8ClampedArray, width: number, height: number) {
	let minX = width;
	let minY = height;
	let maxX = -1;
	let maxY = -1;
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			if (data[(y * width + x) * 4 + 3] === 0) continue;
			minX = Math.min(minX, x);
			minY = Math.min(minY, y);
			maxX = Math.max(maxX, x);
			maxY = Math.max(maxY, y);
		}
	}
	return { minX, minY, maxX, maxY };
}

function randomImage(width: number, height: number, seed: number, density: number) {
	let state = seed;
	const random = () => {
		state = (state * 16807) % 2147483647;
		return state / 2147483647;
	};
	const data = new Uint8ClampedArray(width * height * 4);
	for (let index = 0; index < data.length; index += 1) {
		data[index] = Math.floor(random() * 256);
		if (index % 4 === 3 && random() > density) data[index] = 0;
	}
	return data;
}

describe("findOpaqueBounds", () => {
	it("matches a full scan", () => {
		for (const [width, height, density] of [
			[1, 1, 0.5],
			[7, 3, 0.05],
			[40, 31, 0.01],
			[64, 64, 0.001],
			[33, 17, 0],
		] as const) {
			for (let seed = 1; seed < 12; seed += 1) {
				const data = randomImage(width, height, seed, density);
				expect(findOpaqueBounds(data, width, height)).toEqual(
					bruteForceBounds(data, width, height),
				);
			}
		}
	});
});

describe("invertVisiblePixels", () => {
	it("inverts colour of visible pixels only and keeps alpha", () => {
		const data = randomImage(19, 11, 5, 0.6);
		const expected = new Uint8ClampedArray(data);
		for (let index = 0; index < expected.length; index += 4) {
			if (expected[index + 3] === 0) continue;
			expected[index] = 255 - expected[index];
			expected[index + 1] = 255 - expected[index + 1];
			expected[index + 2] = 255 - expected[index + 2];
		}
		invertVisiblePixels(data);
		expect(data).toEqual(expected);
	});
});
