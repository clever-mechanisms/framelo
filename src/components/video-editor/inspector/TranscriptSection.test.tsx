import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CaptionCue } from "@/lib/scene/model/captions";
import type { ClipRegion } from "@/lib/scene/model/clips";
import { TranscriptSection } from "./TranscriptSection";

vi.mock("@/contexts/I18nContext", () => ({
	useScopedT:
		() =>
		(_key: string, fallback = "", vars: Record<string, string | number> = {}) =>
			fallback.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name] ?? "")),
	useI18n: () => ({ locale: "en" }),
}));

const TIMED: CaptionCue = {
	id: "c1",
	startMs: 0,
	endMs: 2600,
	text: "Hello um world",
	words: [
		{ text: "Hello", startMs: 0, endMs: 800 },
		{ text: "um", startMs: 1000, endMs: 1400, leadingSpace: true },
		{ text: "world", startMs: 1600, endMs: 2600, leadingSpace: true },
	],
};

const CLIPS: ClipRegion[] = [{ id: "clip-1", startMs: 0, endMs: 10000, speed: 1 }];

describe("TranscriptSection", () => {
	it("is hidden when the captions have no word timing", () => {
		const untimed: CaptionCue = { id: "m", startMs: 0, endMs: 1000, text: "typed by hand" };
		expect(
			renderToStaticMarkup(
				<TranscriptSection autoCaptions={[untimed]} clipRegions={CLIPS} />,
			),
		).toBe("");
		expect(
			renderToStaticMarkup(<TranscriptSection autoCaptions={[]} clipRegions={CLIPS} />),
		).toBe("");
	});

	it("lists the words and marks the ones already cut from the video", () => {
		const trimmed: ClipRegion[] = [
			{ id: "a", startMs: 0, endMs: 900, speed: 1 },
			{ id: "b", startMs: 900, endMs: 9500, sourceStartMs: 1500, speed: 1 },
		];
		const html = renderToStaticMarkup(
			<TranscriptSection autoCaptions={[TIMED]} clipRegions={trimmed} />,
		);
		expect(html).toContain("Edit by transcript");
		expect(html).toContain('role="listbox"');
		expect(html.match(/role="option"/g)).toHaveLength(3);
		expect(html).toMatch(/title="Already cut from the video"[^>]*>um</);
		expect(html).not.toMatch(/title="Already cut from the video"[^>]*>Hello</);
		expect(html).toContain("No words selected");
	});
});
