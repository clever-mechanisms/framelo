import { describe, expect, it } from "vitest";
import { buildResolvedAudioPlan } from "@/lib/exporter/audioRoutingEngine";
import { resolveSourceTrackRoutingPolicy } from "@/lib/exporter/sourceTrackRoutingPolicy";
import { buildLocalMediaUrl } from "@/lib/localMediaUrl";
import { createProjectData, normalizeProjectEditor } from "@/lib/project/projectPersistence";
import { resolveSilenceAudioSources } from "../edits/silenceRemoval";
import {
	applyCleanMicPath,
	findMicTrack,
	getMicNoiseRemovalJobKey,
	getMicNoiseRemovalStateFromResponse,
} from "./micNoiseRemoval";

const VIDEO = "/rec/take.mp4";
const SYSTEM = "/rec/take.system.m4a";
const MIC = "/rec/take.mic.m4a";
const CLEAN = "/data/voice-cleanup/0123abcd.mic.m4a";
const CLEAN_RECORDING = "/data/voice-cleanup/4567cdef.recording.m4a";

describe("project persistence of Clean up voice", () => {
	it("opens projects saved before the setting with it off", () => {
		expect(normalizeProjectEditor({}).micNoiseRemoval).toBe("off");
		const legacy = createProjectData(VIDEO, { aspectRatio: "16:9" }).editor;
		expect(normalizeProjectEditor(legacy).micNoiseRemoval).toBe("off");
	});

	it("keeps a saved level and drops unknown values", () => {
		expect(normalizeProjectEditor({ micNoiseRemoval: "strong" }).micNoiseRemoval).toBe(
			"strong",
		);
		expect(
			normalizeProjectEditor({
				micNoiseRemoval: "max" as unknown as "strong",
			}).micNoiseRemoval,
		).toBe("off");
	});

	it("leaves the rest of an old project untouched", () => {
		const before = normalizeProjectEditor({ aspectRatio: "9:16" });
		const { micNoiseRemoval: _level, ...rest } = before;
		const { micNoiseRemoval: _again, ...restAgain } = normalizeProjectEditor({
			aspectRatio: "9:16",
			micNoiseRemoval: "balanced",
		});
		expect(restAgain).toEqual(rest);
	});
});

describe("findMicTrack", () => {
	it("finds the mic sidecar the exporters route as mic", () => {
		const sidecar = { path: MIC, trackId: "mic", embedded: false };
		expect(findMicTrack(VIDEO, [SYSTEM, MIC])).toEqual(sidecar);
		expect(findMicTrack(VIDEO, [MIC])).toEqual(sidecar);
		// A sidecar wins over the video's own track.
		expect(findMicTrack(VIDEO, [MIC], true)).toEqual(sidecar);
	});

	it("returns null for mixed-only and system-only recordings", () => {
		expect(findMicTrack(VIDEO, [VIDEO])).toBeNull();
		expect(findMicTrack(VIDEO, [SYSTEM])).toBeNull();
		expect(findMicTrack(VIDEO, [])).toBeNull();
	});

	it("uses the video's own track when main reports it is the microphone alone", () => {
		const embedded = { path: VIDEO, trackId: "mixed", embedded: true };
		expect(findMicTrack(VIDEO, [], true)).toEqual(embedded);
		expect(findMicTrack(buildLocalMediaUrl(VIDEO), [], true)).toEqual(embedded);
		// Something already replaces the video's track: leave it alone.
		expect(findMicTrack(VIDEO, [SYSTEM], true)).toBeNull();
		expect(findMicTrack(null, [], true)).toBeNull();
	});
});

describe("applyCleanMicPath", () => {
	it("swaps only the mic and moves its start delay with it", () => {
		const swapped = applyCleanMicPath([SYSTEM, MIC], { [MIC]: 120, [SYSTEM]: 40 }, MIC, CLEAN);
		expect(swapped.paths).toEqual([SYSTEM, CLEAN]);
		expect(swapped.startDelayMsByPath).toEqual({ [CLEAN]: 120, [SYSTEM]: 40 });
	});

	it("is a no-op when the mic is not in the list", () => {
		const paths = [SYSTEM];
		const delays = { [SYSTEM]: 10 };
		const swapped = applyCleanMicPath(paths, delays, MIC, CLEAN);
		expect(swapped.paths).toBe(paths);
		expect(swapped.startDelayMsByPath).toBe(delays);
	});

	it("routes the cleaned copy exactly like the original mic in preview and export", () => {
		const original = resolveSourceTrackRoutingPolicy(VIDEO, [SYSTEM, MIC]);
		const swapped = applyCleanMicPath([SYSTEM, MIC], {}, MIC, CLEAN);
		const cleaned = resolveSourceTrackRoutingPolicy(VIDEO, swapped.paths);
		expect(cleaned.pathsByTrack).toEqual({ system: SYSTEM, mic: CLEAN });
		expect(cleaned.playbackPaths).toEqual([SYSTEM, CLEAN]);
		expect(cleaned.muteEmbeddedPreview).toBe(original.muteEmbeddedPreview);
		expect(cleaned.includeEmbeddedInExport).toBe(original.includeEmbeddedInExport);

		// Same gain and timeline binding: clips, trims and speed map onto it unchanged.
		const plan = (paths: string[]) =>
			buildResolvedAudioPlan({
				videoResource: VIDEO,
				sourceAudioFallbackPaths: paths,
				sourceTrackGainById: { mic: 0.5, system: 1 },
			}).tracks.map(({ kind, gain, timelineBinding }) => ({ kind, gain, timelineBinding }));
		expect(plan(swapped.paths)).toEqual(plan([SYSTEM, MIC]));
	});

	it("keeps a mic-only recording on the legacy mic sidecar mix path", () => {
		const swapped = applyCleanMicPath([MIC], {}, MIC, CLEAN);
		const policy = resolveSourceTrackRoutingPolicy(VIDEO, swapped.paths);
		expect(policy.pathsByTrack).toEqual({ mic: CLEAN });
		expect(policy.includeEmbeddedInExport).toBe(true);
		expect(swapped.paths[0].toLowerCase().endsWith(".mic.m4a")).toBe(true);
	});
});

describe("applyCleanMicPath for a recording whose own track is the mic", () => {
	const swapped = applyCleanMicPath([], {}, VIDEO, CLEAN_RECORDING, true);

	it("lists the cleaned copy followed by the video, with no delay", () => {
		expect(swapped).toEqual({ paths: [CLEAN_RECORDING, VIDEO], startDelayMsByPath: {} });
		expect(applyCleanMicPath([VIDEO], {}, VIDEO, CLEAN_RECORDING, true).paths).toEqual([
			CLEAN_RECORDING,
			VIDEO,
		]);
	});

	it("still replaces the video's audio where the exporters spell the video differently", () => {
		// The exporters get the media URL main resolved (here: another letter case); the
		// listed path then no longer matches the video and counts as a companion itself.
		const exporterVideo = "/REC/take.mp4";
		const policy = resolveSourceTrackRoutingPolicy(exporterVideo, swapped.paths);
		expect(policy.playbackPaths).toEqual([CLEAN_RECORDING]);
		expect(policy.includeEmbeddedInExport).toBe(false);
		expect(policy.muteEmbeddedPreview).toBe(true);
	});

	it("plays the copy instead of the video's audio in preview and export, never both", () => {
		const before = resolveSourceTrackRoutingPolicy(VIDEO, []);
		expect(before.includeEmbeddedInExport).toBe(true);
		expect(before.muteEmbeddedPreview).toBe(false);

		const after = resolveSourceTrackRoutingPolicy(VIDEO, swapped.paths);
		expect(after.playbackPaths).toEqual([CLEAN_RECORDING]);
		expect(after.includeEmbeddedInExport).toBe(false);
		expect(after.muteEmbeddedPreview).toBe(true);

		// The preview builds its tracks from the playback paths alone.
		const preview = buildResolvedAudioPlan({
			videoResource: null,
			sourceAudioFallbackPaths: after.playbackPaths,
		});
		expect(preview.tracks.map((track) => track.sourceRef.path)).toEqual([CLEAN_RECORDING]);
	});

	it("keeps the Recording track's volume and the timeline binding", () => {
		const plan = buildResolvedAudioPlan({
			videoResource: VIDEO,
			sourceAudioFallbackPaths: swapped.paths,
			sourceTrackGainById: { mixed: 0.4, mic: 1 },
		});
		expect(plan.pathsByTrack).toEqual({ mixed: CLEAN_RECORDING });
		expect(plan.includeEmbeddedInExport).toBe(false);
		// The "Recording" slider (mixed) applies to the copy as it did to the video's track.
		expect(plan.tracks.filter((track) => track.kind !== "embedded")).toEqual([
			{
				id: `mixed:${CLEAN_RECORDING}`,
				kind: "mixed",
				sourceRef: { path: CLEAN_RECORDING, startDelayMs: 0 },
				gain: 0.4,
				timelineBinding: { startMs: 0, endMs: Number.POSITIVE_INFINITY },
			},
		]);
	});

	it("detects silences on the copy only", () => {
		expect(
			resolveSilenceAudioSources({
				videoResource: VIDEO,
				fallbackPaths: swapped.paths,
				startDelayMsByPath: {},
			}),
		).toEqual([{ path: CLEAN_RECORDING, startDelayMs: 0 }]);
	});
});

describe("getMicNoiseRemovalStateFromResponse", () => {
	it("maps the IPC answers and ignores superseded jobs", () => {
		expect(getMicNoiseRemovalStateFromResponse({ status: "ready", path: CLEAN })).toEqual({
			status: "ready",
		});
		expect(
			getMicNoiseRemovalStateFromResponse({ status: "skipped", reason: "no-noise-floor" }),
		).toEqual({ status: "skipped" });
		expect(
			getMicNoiseRemovalStateFromResponse({ status: "unsupported", reason: "no afftdn" }),
		).toEqual({ status: "unsupported" });
		expect(getMicNoiseRemovalStateFromResponse({ status: "error", error: "x" })).toEqual({
			status: "error",
			error: "x",
		});
		expect(getMicNoiseRemovalStateFromResponse({ status: "cancelled" })).toBeNull();
	});

	it("keys jobs by level and file", () => {
		expect(getMicNoiseRemovalJobKey(MIC, "light")).not.toBe(
			getMicNoiseRemovalJobKey(MIC, "strong"),
		);
		// A sidecar finalized after the editor opened is cleaned again.
		expect(getMicNoiseRemovalJobKey(MIC, "light", 1)).not.toBe(
			getMicNoiseRemovalJobKey(MIC, "light", 0),
		);
	});
});
