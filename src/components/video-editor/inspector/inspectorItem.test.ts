import { describe, expect, it } from "vitest";
import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import {
	formatInspectorSpan,
	getAudioFileName,
	getInspectorItemParentTab,
	type InspectorRegions,
	resolveInspectorItem,
} from "./inspectorItem";

const zoom = (id: string, startMs: number, endMs: number) =>
	({ id, startMs, endMs, depth: 3 }) as ZoomRegion;

const regions = (some: Partial<InspectorRegions>): InspectorRegions => ({
	zoomRegions: [],
	clipRegions: [],
	audioRegions: [],
	autoCaptions: [],
	annotationRegions: [],
	...some,
});

describe("inspector item", () => {
	it("opens zooms, captions and audio inside their own tab", () => {
		expect(getInspectorItemParentTab("zoom", "cursor")).toBe("zoom");
		expect(getInspectorItemParentTab("caption", "look")).toBe("captions");
		expect(getInspectorItemParentTab("audio", "camera")).toBe("audio");
	});

	it("opens clips and annotations inside the active tab", () => {
		expect(getInspectorItemParentTab("clip", "camera")).toBe("camera");
		expect(getInspectorItemParentTab("annotation", "cursor")).toBe("cursor");
	});

	it("names a zoom by its timeline position and carries its region and span", () => {
		const selected = zoom("b", 12_400, 16_000);
		const item = resolveInspectorItem(
			{ kind: "zoom", id: "b" },
			regions({ zoomRegions: [selected, zoom("a", 1_000, 4_800)] }),
			"look",
		);
		expect(item).toEqual({
			kind: "zoom",
			id: "b",
			region: selected,
			parentTab: "zoom",
			index: 2,
			span: { startMs: 12_400, endMs: 16_000 },
		});
		expect(item?.region).toBe(selected);
		expect(item && formatInspectorSpan(item.span)).toBe("0:12.4–0:16.0");
	});

	it("shows captions in timeline time", () => {
		const clips = [
			{ id: "c", startMs: 0, endMs: 4_000, sourceStartMs: 2_000, speed: 1 },
		] as ClipRegion[];
		const item = resolveInspectorItem(
			{ kind: "caption", id: "cue" },
			regions({
				clipRegions: clips,
				autoCaptions: [{ id: "cue", startMs: 3_000, endMs: 4_000, text: "Hi" }],
			}),
			"look",
		);
		expect(item?.parentTab).toBe("captions");
		expect(item?.span).toEqual({ startMs: 1_000, endMs: 2_000 });
	});

	it("shows nothing for an item that is not in the timeline anymore", () => {
		expect(
			resolveInspectorItem({ kind: "annotation", id: "gone" }, regions({}), "cursor"),
		).toBeNull();
		expect(resolveInspectorItem({ kind: "zoom", id: "gone" }, regions({}), "zoom")).toBeNull();
	});

	it("names audio by its file name", () => {
		const item = resolveInspectorItem(
			{ kind: "audio", id: "music" },
			regions({
				audioRegions: [
					{
						id: "music",
						startMs: 0,
						endMs: 1_000,
						audioPath: "/Users/me/Music/soft-piano.mp3",
						volume: 1,
						normalize: false,
					},
				],
			}),
			"cursor",
		);
		expect(item?.kind).toBe("audio");
		expect(item?.kind === "audio" && getAudioFileName(item.region)).toBe("soft-piano.mp3");
	});

	it("numbers annotations among those of the same type", () => {
		const annotation = (id: string, type: AnnotationRegion["type"], startMs: number) =>
			({ id, type, startMs, endMs: startMs + 1_000 }) as AnnotationRegion;
		const annotationRegions = [
			annotation("arrow-late", "figure", 9_000),
			annotation("text", "text", 1_000),
			annotation("arrow-early", "figure", 2_000),
		];
		const item = resolveInspectorItem(
			{ kind: "annotation", id: "arrow-late" },
			regions({ annotationRegions }),
			"look",
		);
		expect(item).toMatchObject({
			kind: "annotation",
			parentTab: "look",
			region: { type: "figure" },
			index: 2,
		});
	});

	it("returns null without a selection", () => {
		expect(resolveInspectorItem(null, regions({}), "zoom")).toBeNull();
	});
});
