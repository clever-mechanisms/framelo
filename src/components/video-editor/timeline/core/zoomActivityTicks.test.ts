import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ZoomEnvelopeLayer } from "../item/ZoomEnvelopeLayer";
import { buildZoomActivityTicks } from "./zoomActivityTicks";

it("maps clicks and typing across cuts, speed changes and repeated source spans", () => {
	const clips = [
		{ id: "fast", startMs: 0, endMs: 500, sourceStartMs: 1000, speed: 2 },
		{ id: "repeat", startMs: 800, endMs: 1800, sourceStartMs: 1000, speed: 1 },
	];
	const point = { cx: 0, cy: 0, interactionType: "double-click" as const };
	expect(
		buildZoomActivityTicks(
			[1500, 900, 1200, 1210, 2000].map((timeMs) => ({ ...point, timeMs })),
			[NaN, 1200, 1203],
			clips,
		),
	).toEqual([
		{ timeMs: 100, kind: "typing" },
		{ timeMs: 100, kind: "click" },
		{ timeMs: 1000, kind: "typing" },
		{ timeMs: 1000, kind: "click" },
		{ timeMs: 1300, kind: "click" },
	]);
});
it("marks the start of a text cursor burst and deduplicates per kind", () => {
	const point = { cx: 0.5, cy: 0.5, cursorType: "text" as const };
	expect(
		buildZoomActivityTicks(
			[
				{ ...point, timeMs: 0, interactionType: "right-click" },
				{ ...point, timeMs: 950 },
			],
			[10, 181],
		),
	).toEqual([
		{ kind: "click", timeMs: 0 },
		{ kind: "typing", timeMs: 0 },
		{ kind: "typing", timeMs: 181 },
	]);
});
it("caps both ramps at 45% and keeps the hold visible on a short block", () => {
	const span = { start: 0, end: 160 };
	const html = renderToStaticMarkup(
		createElement(ZoomEnvelopeLayer, {
			durationMs: 160,
			displaySpan: span,
			range: span,
			rtl: false,
		}),
	);
	expect(html.match(/width:45%/g)).toHaveLength(2);
	expect(html).toContain("data-zoom-hold");
});
