import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { normalizeProjectEditor } from "@/lib/project/projectPersistence";
import { resolveMicNoiseRemovalState } from "./micNoiseRemoval";
import { useMicNoiseRemoval } from "./useMicNoiseRemoval";

const VIDEO = "/rec/take.mp4";
const SYSTEM = "/rec/take.system.m4a";
const MIC = "/rec/take.mic.m4a";

type HookParams = Parameters<typeof useMicNoiseRemoval>[0];

/** Renders the hook once (no effects run on the server renderer, so no IPC is made). */
function renderHookOnce(params: HookParams) {
	let result: ReturnType<typeof useMicNoiseRemoval> | undefined;
	function Probe() {
		result = useMicNoiseRemoval(params);
		return null;
	}
	renderToStaticMarkup(createElement(Probe));
	if (!result) throw new Error("hook did not render");
	return result;
}

describe("useMicNoiseRemoval", () => {
	it("hands an old project's recorded audio to preview and export untouched", () => {
		const level = normalizeProjectEditor({ aspectRatio: "16:9" }).micNoiseRemoval;
		expect(level).toBe("off");
		const paths = [SYSTEM, MIC];
		const delays = { [MIC]: 120 };
		const result = renderHookOnce({
			level,
			videoResource: VIDEO,
			sourceAudioFallbackPaths: paths,
			sourceAudioFallbackStartDelayMsByPath: delays,
			sourceAudioFallbackStatus: "ready",
			micVolume: 1,
		});
		// Same objects, not copies: everything downstream memoizes on them.
		expect(result.sourceAudioFallbackPaths).toBe(paths);
		expect(result.sourceAudioFallbackStartDelayMsByPath).toBe(delays);
		expect(result.sourceAudioFallbackStatus).toBe("ready");
		expect(result.micNoiseRemovalState).toEqual({ status: "off" });
	});

	it("holds exports back while the cleaned copy is being made, playing the raw mic", () => {
		const paths = [SYSTEM, MIC];
		const result = renderHookOnce({
			level: "balanced",
			videoResource: VIDEO,
			sourceAudioFallbackPaths: paths,
			sourceAudioFallbackStartDelayMsByPath: {},
			sourceAudioFallbackStatus: "ready",
			micVolume: 1,
		});
		expect(result.sourceAudioFallbackPaths).toBe(paths);
		expect(result.sourceAudioFallbackStatus).toBe("loading");
		expect(result.micNoiseRemovalState).toEqual({ status: "processing", progress: 0 });
	});

	it("does not touch recordings without a mic track, even with a level saved", () => {
		const paths = [VIDEO];
		const result = renderHookOnce({
			level: "strong",
			videoResource: VIDEO,
			sourceAudioFallbackPaths: paths,
			sourceAudioFallbackStartDelayMsByPath: {},
			sourceAudioFallbackStatus: "ready",
			micVolume: 1,
		});
		expect(result.sourceAudioFallbackPaths).toBe(paths);
		expect(result.sourceAudioFallbackStatus).toBe("ready");
		expect(result.micNoiseRemovalState).toEqual({ status: "no-mic" });
	});

	it("cleans a native mic-only recording's own track, holding exports back meanwhile", () => {
		const paths: string[] = [];
		const params = {
			level: "balanced" as const,
			videoResource: VIDEO,
			sourceAudioFallbackPaths: paths,
			sourceAudioFallbackStartDelayMsByPath: {},
			sourceAudioFallbackStatus: "ready" as const,
			micVolume: 1,
		};
		// Without main's word that the track is the mic, it stays a mixed recording.
		expect(renderHookOnce(params).micNoiseRemovalState).toEqual({ status: "no-mic" });

		const result = renderHookOnce({ ...params, embeddedMicrophone: true });
		// The raw track keeps playing (nothing swapped yet) while exports wait for the copy.
		expect(result.sourceAudioFallbackPaths).toBe(paths);
		expect(result.sourceAudioFallbackStatus).toBe("loading");
		expect(result.micNoiseRemovalState).toEqual({ status: "processing", progress: 0 });

		// Off: untouched, and the control is offered rather than explained away.
		const off = renderHookOnce({ ...params, level: "off", embeddedMicrophone: true });
		expect(off.sourceAudioFallbackPaths).toBe(paths);
		expect(off.sourceAudioFallbackStatus).toBe("ready");
		expect(off.micNoiseRemovalState).toEqual({ status: "off" });
	});

	it("gates a mic-only recording on its Recording volume, not the mic sidecar's", () => {
		const params = {
			level: "balanced" as const,
			videoResource: VIDEO,
			sourceAudioFallbackPaths: [],
			sourceAudioFallbackStartDelayMsByPath: {},
			sourceAudioFallbackStatus: "ready" as const,
			embeddedMicrophone: true,
		};
		expect(
			renderHookOnce({ ...params, micVolume: 1, recordingVolume: 0.01 }).micNoiseRemovalState,
		).toEqual({ status: "muted" });
		expect(
			renderHookOnce({ ...params, micVolume: 0.01, recordingVolume: 1 }).micNoiseRemovalState,
		).toEqual({ status: "processing", progress: 0 });
	});
});

describe("resolveMicNoiseRemovalState", () => {
	const base = {
		level: "balanced" as const,
		micPath: MIC,
		sourceAudioFallbackStatus: "ready" as const,
		micAudible: true,
		jobState: undefined,
	};

	it("explains a missing mic track before any level is picked", () => {
		expect(resolveMicNoiseRemovalState({ ...base, level: "off", micPath: null })).toEqual({
			status: "no-mic",
		});
		expect(resolveMicNoiseRemovalState({ ...base, micPath: null })).toEqual({
			status: "no-mic",
		});
	});

	it("claims nothing about the mic while the recorded tracks are still loading", () => {
		expect(
			resolveMicNoiseRemovalState({
				...base,
				level: "off",
				micPath: null,
				sourceAudioFallbackStatus: "loading",
			}),
		).toEqual({ status: "off" });
		expect(
			resolveMicNoiseRemovalState({
				...base,
				micPath: null,
				sourceAudioFallbackStatus: "loading",
			}),
		).toEqual({ status: "processing", progress: 0 });
	});

	it("reports muted mics, failed audio and job states", () => {
		expect(resolveMicNoiseRemovalState({ ...base, micAudible: false })).toEqual({
			status: "muted",
		});
		expect(
			resolveMicNoiseRemovalState({ ...base, sourceAudioFallbackStatus: "error" }).status,
		).toBe("error");
		expect(resolveMicNoiseRemovalState({ ...base, jobState: { status: "ready" } })).toEqual({
			status: "ready",
		});
		expect(resolveMicNoiseRemovalState({ ...base, level: "off" })).toEqual({ status: "off" });
	});
});
