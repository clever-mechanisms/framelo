import type { Graphics } from "pixi.js";
import { describe, expect, it, vi } from "vitest";
import {
	drawSquircleRingOnCanvas,
	drawSquircleRingOnGraphics,
	getSquirclePathPoints,
	getSquircleRingOuterRect,
} from "./squircle";

const rect = { x: 100, y: 50, width: 400, height: 200, radius: 24 };

describe("getSquircleRingOuterRect", () => {
	it("grows the shape and its corner radius by the ring width", () => {
		expect(getSquircleRingOuterRect(rect, 6)).toEqual({
			x: 94,
			y: 44,
			width: 412,
			height: 212,
			radius: 30,
		});
	});

	it("grows from the clamped radius, so the ring stays even on fully round ends", () => {
		expect(getSquircleRingOuterRect({ ...rect, radius: 500 }, 4).radius).toBe(104);
	});

	it("rounds the outer edge of a square-cornered shape by the ring width", () => {
		expect(getSquircleRingOuterRect({ ...rect, radius: 0 }, 5).radius).toBe(5);
	});
});

describe("drawSquircleRingOnGraphics", () => {
	function createGraphics() {
		const calls: string[] = [];
		const graphics = {
			moveTo: vi.fn(() => calls.push("moveTo")),
			lineTo: vi.fn(),
			closePath: vi.fn(() => calls.push("closePath")),
			fill: vi.fn(() => calls.push("fill")),
			cut: vi.fn(() => calls.push("cut")),
		};
		return { graphics, calls };
	}

	it("fills the grown shape and cuts the content shape out of it", () => {
		const { graphics, calls } = createGraphics();
		drawSquircleRingOnGraphics(graphics as unknown as Graphics, rect, 6, {
			color: 0x2563eb,
			alpha: 0.5,
		});

		expect(calls).toEqual(["moveTo", "closePath", "fill", "moveTo", "closePath", "cut"]);
		expect(graphics.fill).toHaveBeenCalledWith({ color: 0x2563eb, alpha: 0.5 });
		const outerStart = getSquirclePathPoints(getSquircleRingOuterRect(rect, 6))[0];
		const innerStart = getSquirclePathPoints(rect)[0];
		expect(graphics.moveTo).toHaveBeenNthCalledWith(1, outerStart.x, outerStart.y);
		expect(graphics.moveTo).toHaveBeenNthCalledWith(2, innerStart.x, innerStart.y);
	});

	it("draws nothing for a zero-width ring", () => {
		const { graphics, calls } = createGraphics();
		drawSquircleRingOnGraphics(graphics as unknown as Graphics, rect, 0, {
			color: 0,
			alpha: 1,
		});
		expect(calls).toEqual([]);
	});
});

describe("drawSquircleRingOnCanvas", () => {
	it("builds one path with the outer and inner shapes for an even-odd fill", () => {
		const calls: string[] = [];
		const ctx = {
			beginPath: vi.fn(() => calls.push("beginPath")),
			moveTo: vi.fn(() => calls.push("moveTo")),
			lineTo: vi.fn(),
			closePath: vi.fn(() => calls.push("closePath")),
		};
		drawSquircleRingOnCanvas(ctx as unknown as CanvasRenderingContext2D, rect, 6);

		expect(calls).toEqual(["beginPath", "moveTo", "closePath", "moveTo", "closePath"]);
	});
});
