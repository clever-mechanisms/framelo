import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SILENCE_REMOVAL_OPTIONS } from "../edits/silenceRemoval";
import type { SilenceRemovalController } from "../hooks/useSilenceRemoval";
import { RemoveSilencesSection } from "./RemoveSilencesSection";

vi.mock("@/contexts/I18nContext", () => {
	const t = (_key: string, fallback = "", vars: Record<string, string | number> = {}) =>
		fallback.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name] ?? ""));
	return { useScopedT: () => t, useI18n: () => ({ t, locale: "en" }) };
});

function controller(overrides: Partial<SilenceRemovalController> = {}): SilenceRemovalController {
	return {
		status: "ready",
		options: DEFAULT_SILENCE_REMOVAL_OPTIONS,
		setOptions: () => {},
		preview: {
			cutCount: 3,
			savedMs: 6220,
			silenceCount: 2,
			fillerCount: 1,
			leavesNoVideo: false,
		},
		hasTranscript: true,
		fillerLanguage: "en",
		skippedFillers: 0,
		analyze: () => {},
		apply: () => {},
		...overrides,
	};
}

describe("RemoveSilencesSection", () => {
	it("previews the number of cuts and the time saved before removing", () => {
		const html = renderToStaticMarkup(<RemoveSilencesSection controller={controller()} />);
		expect(html).toContain("Remove silences");
		expect(html).toContain("3 cuts · saves 6.2 s");
		expect(html).toContain("Pauses: 2 · Filler words: 1");
		expect(html).toMatch(/<button[^>]*>(?:(?!<\/button>).)*Remove from video/);
		expect(html).not.toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Remove from video/);
	});

	it("waits for silence detection and asks for captions before offering fillers", () => {
		const html = renderToStaticMarkup(
			<RemoveSilencesSection
				controller={controller({
					status: "analyzing",
					hasTranscript: false,
					preview: {
						cutCount: 0,
						savedMs: 0,
						silenceCount: 0,
						fillerCount: 0,
						leavesNoVideo: false,
					},
				})}
			/>,
		);
		expect(html).toContain("Listening for pauses…");
		expect(html).toContain("Generate captions in the Captions tab to find filler words.");
		expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Remove from video/);
	});

	it("says when there is nothing to remove or no sound to check", () => {
		const html = renderToStaticMarkup(
			<RemoveSilencesSection
				controller={controller({
					status: "no-audio",
					preview: {
						cutCount: 0,
						savedMs: 0,
						silenceCount: 0,
						fillerCount: 0,
						leavesNoVideo: false,
					},
				})}
			/>,
		);
		expect(html).toContain("Nothing to remove.");
		expect(html).toContain("This video has no recorded sound to check for pauses.");
	});

	it("does not offer a removal that would leave no video", () => {
		const html = renderToStaticMarkup(
			<RemoveSilencesSection
				controller={controller({
					preview: {
						cutCount: 1,
						savedMs: 10_000,
						silenceCount: 1,
						fillerCount: 0,
						leavesNoVideo: true,
					},
				})}
			/>,
		);
		expect(html).toContain("Removing these would leave no video.");
		expect(html).not.toContain("saves");
		expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Remove from video/);
	});

	it("shows the silence threshold and the transcript language's fillers", () => {
		const html = renderToStaticMarkup(
			<RemoveSilencesSection
				controller={controller({
					options: { ...DEFAULT_SILENCE_REMOVAL_OPTIONS, thresholdDb: -45 },
					fillerLanguage: "de",
				})}
			/>,
		);
		expect(html).toContain("Silence threshold");
		expect(html).toMatch(/<output[^>]*>-45 dB<\/output>/);
		expect(html).toMatch(/type="range" min="-60" max="-20" step="1"/);
		expect(html).toContain("Found in the captions: äh, ähm, öh, hmm and similar.");
		expect(html).not.toContain("um, uh");
	});
});
