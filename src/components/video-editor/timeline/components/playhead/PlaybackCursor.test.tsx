import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FakeElement, installMinimalDom } from "../../../testing/minimalDom";
import { editorPlayheadStore } from "../../../videoPlayback/playheadStore";
import PlaybackCursor from "./PlaybackCursor";

vi.mock("dnd-timeline", () => ({
	useTimelineContext: () => ({
		sidebarWidth: 0,
		direction: "ltr",
		range: { start: 0, end: 10_000 },
		valueToPixels: (value: number) => value / 10,
		pixelsToValue: (pixels: number) => pixels * 10,
	}),
}));

let dom: ReturnType<typeof installMinimalDom>;
let root: Root;

beforeEach(() => {
	dom = installMinimalDom();
	editorPlayheadStore.setTime(0);
	root = createRoot(dom.container as unknown as HTMLElement);
});

afterEach(() => {
	act(() => root.unmount());
	editorPlayheadStore.setTime(0);
	dom.cleanup();
});

function playheadCap() {
	return dom.container.findAllByAttribute("data-testid", "playhead-cap")[0];
}

describe("PlaybackCursor", () => {
	it("follows the playhead store by itself, with no new props from the timeline", () => {
		act(() => {
			root.render(
				<PlaybackCursor clips={[]} videoDurationMs={10_000} timelineRef={createRef()} />,
			);
		});
		expect(playheadCap()?.getAttribute("aria-label")).toBe("Playhead 0:00.0");

		act(() => editorPlayheadStore.setTime(3.2));
		const cap = playheadCap();
		expect(cap?.getAttribute("aria-label")).toBe("Playhead 0:03.2");
		expect((cap?.parentElement as FakeElement | null)?.style.left).toBe("320px");
	});
});
