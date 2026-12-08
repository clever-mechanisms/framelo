import type { Graphics } from "pixi.js";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_FRAME_BORDER } from "@/lib/scene/frame/frameStyle";
import { drawFrameBorder } from "./layoutUtils";

function createGraphics() {
	return {
		visible: true,
		clear: vi.fn(),
		moveTo: vi.fn(),
		lineTo: vi.fn(),
		closePath: vi.fn(),
		fill: vi.fn(),
		cut: vi.fn(),
	};
}

const rect = { x: 40, y: 30, width: 560, height: 315, radius: 25 };

describe("drawFrameBorder", () => {
	it("hides the border layer when the border is off", () => {
		const graphics = createGraphics();
		drawFrameBorder(graphics as unknown as Graphics, rect, DEFAULT_FRAME_BORDER, 640);

		expect(graphics.clear).toHaveBeenCalled();
		expect(graphics.fill).not.toHaveBeenCalled();
		expect(graphics.visible).toBe(false);
	});

	it("fills the ring with the border color and opacity", () => {
		const graphics = createGraphics();
		drawFrameBorder(
			graphics as unknown as Graphics,
			rect,
			{ enabled: true, width: 2, color: "#EF4444", opacity: 0.6 },
			640,
		);

		expect(graphics.fill).toHaveBeenCalledWith({ color: 0xef4444, alpha: 0.6 });
		expect(graphics.cut).toHaveBeenCalledTimes(1);
		expect(graphics.visible).toBe(true);
	});

	it("draws the same proportion of the scene at preview and export widths", () => {
		const border = { enabled: true, width: 2, color: "#FFFFFF", opacity: 1 };
		const preview = createGraphics();
		const exportFrame = createGraphics();
		drawFrameBorder(preview as unknown as Graphics, rect, border, 640);
		drawFrameBorder(
			exportFrame as unknown as Graphics,
			{ x: 120, y: 90, width: 1680, height: 945, radius: 75 },
			border,
			1920,
		);

		// The outer edge starts at the grown shape's top edge: 2 px above at 640, 6 px at 1920.
		expect(preview.moveTo.mock.calls[0]?.[1]).toBe(28);
		expect(exportFrame.moveTo.mock.calls[0]?.[1]).toBe(84);
	});
});
