import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { hasLabelAction, hasSpokenLabel } from "@/lib/scene/camera/speechCadenceLexicon";
import {
	buildEditorialAiZoomPlan,
	type EditorialAiZoomOptions,
	type EditorialAiZoomPlan,
	type EditorialZoomRegion,
} from "@/lib/scene/camera/speechCadenceZoom";
import { buildSpeechClauses, detectDeicticCues } from "@/lib/scene/camera/speechClauses";
import type { CaptionCue } from "@/lib/scene/model/captions";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { ZoomRegion } from "@/lib/scene/model/zoom";
import { clamp } from "@/lib/valueNormalization";
import type { VisionAnalyzeResult, VisionFrameInput } from "../../../../shared/ipc/contract/vision";
import type { VideoPlaybackRef } from "../videoPlayback/videoPlaybackRef";

export type EditorialAiZoomPhase =
	| "idle"
	| "sampling-frames"
	| "analyzing-vision"
	| "building-plan"
	| "done"
	| "canceled"
	| "error";
export interface EditorialAiZoomProgress {
	phase: EditorialAiZoomPhase;
	completed: number;
	total: number;
}
type PlanSummary = EditorialAiZoomPlan["summary"];
export interface EditorialAiZoomRunSummary extends PlanSummary {
	visionAvailable: boolean;
	visionReason?: string;
	regions: EditorialZoomRegion[];
}
export interface UseEditorialAiZoomParams {
	totalMs: number;
	captionCues: readonly CaptionCue[];
	zoomRegions: readonly ZoomRegion[];
	cursorTelemetry?: readonly CursorTelemetryPoint[];
	videoPlaybackRef?: RefObject<Pick<VideoPlaybackRef, "video"> | null>;
	videoElement?: HTMLVideoElement | null;
	onApplyZoomRegions?: (regions: ZoomRegion[], summary: EditorialAiZoomRunSummary) => void;
	maxVisionKeyframes?: number;
	fastVision?: boolean;
	captureFrameAtMs?: (timeMs: number) => Promise<string | null>;
}
export interface UseEditorialAiZoomResult {
	runEditorialAiZoom: (
		overrides?: Partial<EditorialAiZoomOptions>,
	) => Promise<EditorialAiZoomRunSummary | null>;
	isAnalyzing: boolean;
	progress: EditorialAiZoomProgress;
	lastSummary: EditorialAiZoomRunSummary | null;
	cancel: () => void;
}

type KeyframeInput = Pick<
	UseEditorialAiZoomParams,
	"captionCues" | "zoomRegions" | "totalMs" | "maxVisionKeyframes"
>;
const midpoint = (span: { startMs: number; endMs: number }) => (span.startMs + span.endMs) / 2;

export function selectEditorialKeyframeTimes({
	captionCues,
	zoomRegions,
	totalMs,
	maxVisionKeyframes = 10,
}: KeyframeInput) {
	const budget = clamp(Math.floor(maxVisionKeyframes), 0, 24);
	const clauses = buildSpeechClauses(captionCues);
	const hits = detectDeicticCues(clauses);
	const tiers = [
		[...hits, ...captionCues.filter((c) => hasLabelAction(c.text))],
		zoomRegions,
		captionCues.filter((c) => hasSpokenLabel(c.text)),
	];
	const selected = new Set<number>();
	for (const tier of tiers) {
		const times = [...new Set(tier.map((s) => Math.round(clamp(midpoint(s), 0, totalMs))))]
			.filter((t) => !selected.has(t))
			.sort((a, b) => a - b);
		const take = Math.min(times.length, budget - selected.size);
		for (let i = 0; i < take; i++)
			selected.add(times[Math.round((i * (times.length - 1)) / Math.max(1, take - 1))]);
	}
	return [...selected].sort((a, b) => a - b);
}

function seek(video: HTMLVideoElement, time: number, signal?: AbortSignal) {
	signal?.throwIfAborted();
	if (!video.seeking && Math.abs(video.currentTime - time) < 0.0001 && video.readyState >= 2)
		return Promise.resolve();
	return new Promise<void>((resolve, reject) => {
		const finish = (error?: Error) => {
			clearTimeout(timer);
			video.removeEventListener("seeked", ready);
			video.removeEventListener("error", fail);
			signal?.removeEventListener("abort", fail);
			if (error) reject(error);
			else resolve();
		};
		const ready = () => {
			if (!video.seeking) finish();
		};
		const fail = () => finish(new Error("Frame seek interrupted."));
		const timer = setTimeout(fail, 1500);
		video.addEventListener("seeked", ready);
		video.addEventListener("error", fail, { once: true });
		signal?.addEventListener("abort", fail, { once: true });
		try {
			video.currentTime = time;
		} catch {
			fail();
		}
	});
}

type Capture = NonNullable<UseEditorialAiZoomParams["captureFrameAtMs"]>;
type Progress = (phase: EditorialAiZoomPhase, completed?: number, total?: number) => void;

async function collectFrames(
	times: number[],
	capture: Capture,
	signal: AbortSignal,
	progress: Progress,
) {
	const frames: VisionFrameInput[] = [];
	progress("sampling-frames", 0, times.length);
	for (const [i, timeMs] of times.entries()) {
		signal.throwIfAborted();
		try {
			const imageDataUrl = await capture(timeMs);
			if (imageDataUrl) frames.push({ timeMs, imageDataUrl });
		} catch {
			// A missing frame still leaves speech and other keyframes available.
		}
		signal.throwIfAborted();
		progress("sampling-frames", i + 1, times.length);
	}
	return frames;
}

const videoSessions = new WeakMap<HTMLVideoElement, Promise<unknown>>();

async function sampleVideo(
	video: HTMLVideoElement,
	times: number[],
	signal: AbortSignal,
	progress: Progress,
) {
	const canvas = document.createElement("canvas");
	const context = canvas.getContext("2d");
	if (!context || !video.videoWidth || !video.videoHeight) return [];
	canvas.width = Math.min(1280, video.videoWidth);
	canvas.height = Math.max(1, Math.round((video.videoHeight * canvas.width) / video.videoWidth));
	const original = video.currentTime;
	const playing = !video.paused;
	video.pause();
	try {
		return await collectFrames(
			times,
			async (time) => {
				await seek(video, Math.min(time / 1000, video.duration || Infinity), signal);
				context.drawImage(video, 0, 0, canvas.width, canvas.height);
				return canvas.toDataURL("image/jpeg", 0.82);
			},
			signal,
			progress,
		);
	} finally {
		await seek(video, original).catch(() => undefined);
		if (playing) void video.play().catch(() => undefined);
	}
}

async function sample(params: UseEditorialAiZoomParams, signal: AbortSignal, progress: Progress) {
	const times = selectEditorialKeyframeTimes(params);
	if (!times.length) return [];
	if (params.captureFrameAtMs)
		return collectFrames(times, params.captureFrameAtMs, signal, progress);
	const video = params.videoElement ?? params.videoPlaybackRef?.current?.video;
	if (!video || typeof document === "undefined") return [];
	// A superseding run on the same element must start after playback has been restored.
	const previous = videoSessions.get(video) ?? Promise.resolve();
	const session = previous
		.catch(() => undefined)
		.then(() => {
			signal.throwIfAborted();
			return sampleVideo(video, times, signal, progress);
		});
	videoSessions.set(video, session);
	try {
		return await session;
	} finally {
		if (videoSessions.get(video) === session) videoSessions.delete(video);
	}
}

async function analyzeKeyframes(
	params: UseEditorialAiZoomParams,
	requestId: string,
	signal: AbortSignal,
	progress: Progress,
): Promise<VisionAnalyzeResult | undefined> {
	const api = globalThis.window?.electronAPI;
	if (!api?.analyzeVisionFrames) return;
	try {
		const frames = await sample(params, signal, progress);
		signal.throwIfAborted();
		if (!frames.length) return;
		progress("analyzing-vision", 0, frames.length);
		return await api.analyzeVisionFrames({
			requestId,
			frames,
			fast: params.fastVision ?? true,
		});
	} catch (error) {
		signal.throwIfAborted();
		return {
			success: false,
			available: false,
			frames: [],
			reason: "failed",
			error: String(error),
		};
	}
}

async function visionUntilCanceled(
	params: UseEditorialAiZoomParams,
	run: { id: string; controller: AbortController },
	update: Progress,
) {
	const { signal } = run.controller;
	let abort!: () => void;
	try {
		const canceled = new Promise<undefined>((resolve) => {
			abort = () => resolve(undefined);
			signal.addEventListener("abort", abort, { once: true });
		});
		return await Promise.race([canceled, analyzeKeyframes(params, run.id, signal, update)]);
	} finally {
		signal.removeEventListener("abort", abort);
	}
}

function plainRegion({
	provenance: _source,
	matchedLabel: _label,
	...region
}: EditorialZoomRegion) {
	return region;
}

export function useEditorialAiZoom(params: UseEditorialAiZoomParams): UseEditorialAiZoomResult {
	const [progress, setProgress] = useState<EditorialAiZoomProgress>({
		phase: "idle",
		completed: 0,
		total: 0,
	});
	const [lastSummary, setSummary] = useState<EditorialAiZoomRunSummary | null>(null);
	const active = useRef<{ id: string; controller: AbortController } | null>(null);
	const mounted = useRef(true);
	const stop = useCallback(() => {
		const run = active.current;
		if (!run) return false;
		active.current = null;
		run.controller.abort();
		void globalThis.window?.electronAPI?.cancelVisionAnalysis?.(run.id)?.catch(() => undefined);
		return true;
	}, []);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
			stop();
		};
	}, [stop]);
	const cancel = useCallback(() => {
		if (stop() && mounted.current) setProgress({ phase: "canceled", completed: 0, total: 0 });
	}, [stop]);

	const runEditorialAiZoom = useCallback(
		async (options?: EditorialAiZoomOptions) => {
			stop();
			if (!mounted.current) return null;
			const run = { id: crypto.randomUUID(), controller: new AbortController() };
			active.current = run;
			const current = () => active.current === run && mounted.current;
			const update: Progress = (phase, completed = 0, total = 0) => {
				if (current()) setProgress({ phase, completed, total });
			};
			try {
				const vision = await visionUntilCanceled(params, run, update);
				if (!current()) return null;
				if (vision?.canceled) {
					update("canceled");
					return null;
				}
				update("building-plan");
				const plan = buildEditorialAiZoomPlan({
					totalMs: params.totalMs,
					cues: params.captionCues,
					candidates: params.zoomRegions,
					cursorTelemetry: params.cursorTelemetry,
					visionFrames: vision?.available ? vision.frames : [],
					options,
				});
				const summary = {
					...plan.summary,
					regions: plan.regions,
					visionAvailable: vision?.available ?? false,
					visionReason: vision?.reason,
				};
				params.onApplyZoomRegions?.(plan.regions.map(plainRegion), summary);
				if (!current()) return null;
				setSummary(summary);
				update("done", 1, 1);
				return summary;
			} catch {
				update("error");
				return null;
			} finally {
				if (current()) active.current = null;
			}
		},
		[params, stop],
	);
	return {
		runEditorialAiZoom,
		progress,
		lastSummary,
		cancel,
		isAnalyzing: ["sampling-frames", "analyzing-vision", "building-plan"].includes(
			progress.phase,
		),
	};
}
