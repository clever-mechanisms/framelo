import { describe, expect, it } from "vitest";
import { createWebcamBubbleBox, layoutWebcamBubble } from "@/lib/scene/compositor/webcamBubble";
import { DEFAULT_SCENE_SETTINGS, type WebcamSettings } from "@/lib/scene/sceneSettings";
import {
	applyWebcamBubbleStyles,
	createWebcamBubbleLayoutMemo,
	createWebcamBubbleStyleCache,
	hideWebcamBubble,
	layoutWebcamBubbleOnChange,
} from "./webcamBubbleStyle";

/** An element whose style records every write. */
function createElement() {
	const writes: string[] = [];
	const values: Record<string, string> = {};
	const style = new Proxy(values, {
		set(target, key, value) {
			writes.push(String(key));
			target[String(key)] = value;
			return true;
		},
		get(target, key) {
			if (key === "setProperty") {
				return (name: string, value: string) => {
					writes.push(name);
					target[name] = value;
				};
			}
			return target[String(key)] ?? "";
		},
	});
	return { element: { style } as unknown as HTMLElement, writes, values };
}

const box = (patch: Partial<{ x: number; y: number; width: number; height: number }> = {}) => ({
	x: 10,
	y: 20,
	width: 200,
	height: 150,
	radius: 24,
	...patch,
});

describe("applyWebcamBubbleStyles", () => {
	it("writes every style the first time", () => {
		const bubble = createElement();
		const inner = createElement();
		applyWebcamBubbleStyles(
			bubble.element,
			inner.element,
			box(),
			0.5,
			createWebcamBubbleStyleCache(),
		);
		expect(bubble.values).toMatchObject({
			display: "block",
			left: "10px",
			top: "20px",
			width: "200px",
			height: "150px",
			aspectRatio: "200 / 150",
			borderRadius: "0px",
			boxShadow: "none",
		});
		expect(bubble.values.filter).toContain("drop-shadow");
		expect(inner.values).toMatchObject({
			borderRadius: "0px",
			overflow: "hidden",
			contain: "paint",
		});
		expect(inner.values.clipPath).toMatch(/^path\('M/);
		expect(inner.values["-webkit-clip-path"]).toBe(inner.values.clipPath);
	});

	it("writes nothing while the bubble holds still", () => {
		const bubble = createElement();
		const inner = createElement();
		const cache = createWebcamBubbleStyleCache();
		applyWebcamBubbleStyles(bubble.element, inner.element, box(), 0.5, cache);
		bubble.writes.length = 0;
		inner.writes.length = 0;
		for (let i = 0; i < 3; i++)
			applyWebcamBubbleStyles(bubble.element, inner.element, box(), 0.5, cache);
		expect(bubble.writes).toEqual([]);
		expect(inner.writes).toEqual([]);
	});

	it("writes only what changed", () => {
		const bubble = createElement();
		const inner = createElement();
		const cache = createWebcamBubbleStyleCache();
		applyWebcamBubbleStyles(bubble.element, inner.element, box(), 0.5, cache);
		bubble.writes.length = 0;
		inner.writes.length = 0;

		applyWebcamBubbleStyles(bubble.element, inner.element, box({ x: 12 }), 0.5, cache);
		expect(bubble.writes).toEqual(["left"]);
		expect(inner.writes).toEqual([]);

		bubble.writes.length = 0;
		applyWebcamBubbleStyles(bubble.element, inner.element, box({ x: 12 }), 0.8, cache);
		expect(bubble.writes).toEqual(["filter"]);

		bubble.writes.length = 0;
		applyWebcamBubbleStyles(
			bubble.element,
			inner.element,
			box({ x: 12, width: 180 }),
			0.8,
			cache,
		);
		expect(bubble.writes).toEqual(["width", "height", "aspectRatio", "filter"]);
		expect(inner.writes).toEqual(["clipPath", "-webkit-clip-path"]);
	});

	it("shows the bubble again after something else hid it", () => {
		const bubble = createElement();
		const inner = createElement();
		const cache = createWebcamBubbleStyleCache();
		applyWebcamBubbleStyles(bubble.element, inner.element, box(), 0.5, cache);
		hideWebcamBubble(bubble.element);
		expect(bubble.values.display).toBe("none");
		bubble.writes.length = 0;
		applyWebcamBubbleStyles(bubble.element, inner.element, box(), 0.5, cache);
		expect(bubble.writes).toEqual(["display"]);
		expect(bubble.values.display).toBe("block");
		bubble.writes.length = 0;
		hideWebcamBubble(bubble.element);
		hideWebcamBubble(bubble.element);
		expect(bubble.writes).toEqual(["display"]);
	});

	it("starts over for a new element", () => {
		const cache = createWebcamBubbleStyleCache();
		const inner = createElement();
		applyWebcamBubbleStyles(createElement().element, inner.element, box(), 0.5, cache);
		const next = createElement();
		applyWebcamBubbleStyles(next.element, inner.element, box(), 0.5, cache);
		expect(next.values).toMatchObject({ left: "10px", top: "20px", width: "200px" });
	});
});

describe("layoutWebcamBubbleOnChange", () => {
	const webcam = (reactToZoom: boolean) =>
		({ ...DEFAULT_SCENE_SETTINGS.webcam, enabled: true, reactToZoom }) as WebcamSettings;

	it("lays out again only when an input it reads changes", () => {
		const settings = webcam(false);
		const memo = createWebcamBubbleLayoutMemo();
		const out = createWebcamBubbleBox();
		const first = { ...layoutWebcamBubbleOnChange(settings, 30, 1280, 720, 1, out, memo) };
		expect(first).toEqual(
			layoutWebcamBubble(settings, 30, 1280, 720, 1, createWebcamBubbleBox()),
		);

		// The zoom is ignored when the bubble does not react to it: the box is left as is.
		out.x = -1;
		layoutWebcamBubbleOnChange(settings, 30, 1280, 720, 2, out, memo);
		expect(out.x).toBe(-1);

		layoutWebcamBubbleOnChange(settings, 30, 1000, 720, 2, out, memo);
		expect(out).toEqual(
			layoutWebcamBubble(settings, 30, 1000, 720, 2, createWebcamBubbleBox()),
		);
	});

	it("follows the zoom when the bubble reacts to it", () => {
		const settings = webcam(true);
		const memo = createWebcamBubbleLayoutMemo();
		const out = createWebcamBubbleBox();
		layoutWebcamBubbleOnChange(settings, 30, 1280, 720, 1, out, memo);
		layoutWebcamBubbleOnChange(settings, 30, 1280, 720, 2, out, memo);
		expect(out).toEqual(
			layoutWebcamBubble(settings, 30, 1280, 720, 2, createWebcamBubbleBox()),
		);
	});
});
