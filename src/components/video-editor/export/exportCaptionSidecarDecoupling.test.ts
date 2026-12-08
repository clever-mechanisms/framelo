import { describe, expect, it } from "vitest";
import { resolveCaptionSidecarExport } from "./useEditorExportController";
import { normalizeCaptionSidecarFormat } from "./useExportSettings";

const sampleCues = [
	{ startMs: 0, endMs: 1500, text: "Hello world" },
	{ startMs: 2000, endMs: 4200, text: "Clean video with sidecars" },
];

describe("decoupled caption sidecar export", () => {
	it("enables sidecar export whenever projected cues exist, independent of burn-in", () => {
		expect(
			resolveCaptionSidecarExport({
				projectedCues: sampleCues,
				includeCaptionSidecar: true,
				format: "srt",
			}),
		).toEqual({
			hasCaptionsForSidecar: true,
			captionSidecarPayload: { format: "srt", cues: sampleCues },
		});

		expect(
			resolveCaptionSidecarExport({
				projectedCues: sampleCues,
				includeCaptionSidecar: true,
				format: "vtt",
			}),
		).toEqual({
			hasCaptionsForSidecar: true,
			captionSidecarPayload: { format: "vtt", cues: sampleCues },
		});

		expect(
			resolveCaptionSidecarExport({
				projectedCues: sampleCues,
				includeCaptionSidecar: true,
				format: "both",
			}),
		).toEqual({
			hasCaptionsForSidecar: true,
			captionSidecarPayload: { format: "both", cues: sampleCues },
		});
	});

	it("omits payload when sidecar toggle is off or no projected cues exist", () => {
		expect(
			resolveCaptionSidecarExport({
				projectedCues: sampleCues,
				includeCaptionSidecar: false,
				format: "both",
			}),
		).toEqual({
			hasCaptionsForSidecar: true,
			captionSidecarPayload: undefined,
		});

		expect(
			resolveCaptionSidecarExport({
				projectedCues: [],
				includeCaptionSidecar: true,
				format: "both",
			}),
		).toEqual({
			hasCaptionsForSidecar: false,
			captionSidecarPayload: undefined,
		});
	});

	it("normalizes persisted sidecar format values with a safe fallback", () => {
		expect(normalizeCaptionSidecarFormat("srt")).toBe("srt");
		expect(normalizeCaptionSidecarFormat("vtt")).toBe("vtt");
		expect(normalizeCaptionSidecarFormat("both")).toBe("both");
		expect(normalizeCaptionSidecarFormat("ass")).toBe("both");
		expect(normalizeCaptionSidecarFormat(null)).toBe("both");
	});
});
