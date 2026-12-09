import type { Span } from "dnd-timeline";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
} from "react";
import { useScopedT } from "@/contexts/I18nContext";
import type { KeystrokeEvent } from "@/lib/keystrokes";
import {
	isAutoZoomRegion,
	type SmartAutoZoomPreset,
	type SmartZoomRegionMetadata,
	type SmartZoomTelemetryExtras,
	type VideoFrameSampler,
} from "@/lib/scene/camera/smartZoomTypes";
import type { CursorTelemetryPoint } from "@/lib/scene/model/cursor";
import type { ZoomFocus, ZoomRegion } from "@/lib/scene/model/zoom";
import { findClipBoundsForTime, type ZoomClip } from "../../../autoZoom/clipTelemetryMapping";
import {
	buildInteractionZoomSuggestions,
	buildSmartAutoZoomSuggestions,
	type InteractionZoomSuggestionResult,
	type SuggestedZoomRegion,
} from "../../zoomSuggestionUtils";
import { timelineNotifications } from "../utils/timelineNotifications";

interface SmartZoomInputs {
	keystrokeEvents?: KeystrokeEvent[];
	telemetryExtras?: SmartZoomTelemetryExtras;
	autoZoomPreset?: SmartAutoZoomPreset;
	frameSampler?: VideoFrameSampler | ((signal?: AbortSignal) => VideoFrameSampler | null);
	onReplaceAutoZooms?: (suggestions: SuggestedZoomRegion[]) => void;
}
type NativeExtrasReader = () => Promise<SmartZoomTelemetryExtras | undefined>;
export const TimelineSmartZoomContext = createContext<
	SmartZoomInputs & { loadTelemetryExtras?: NativeExtrasReader }
>({});
export interface SuggestZoomsOptions {
	quiet?: boolean;
	replaceAuto?: boolean;
	preset?: SmartAutoZoomPreset;
}
interface UseTimelineZoomActionsParams extends SmartZoomInputs {
	timeline: {
		videoDuration: number;
		totalMs: number;
		/** Reads the playhead (ms) at action time; must be stable. */
		getCurrentTimeMs: () => number;
	};
	regions: {
		zoom: ZoomRegion[];
		clip: ZoomClip[];
	};
	cursorTelemetry: CursorTelemetryPoint[];
	options: {
		disableAutoSuggestedZooms: boolean;
	};
	autoSuggestZoomsTrigger: number;
	onAutoSuggestZoomsConsumed?: () => void;
	onZoomAdded: (span: Span) => void;
	onZoomSuggested?: (span: Span, focus: ZoomFocus, metadata?: SmartZoomRegionMetadata) => void;
}

const emptyMessage = {
	"no-telemetry": ["zoom.noUsableTelemetry", "zoom.notEnoughMovement"],
	"no-interactions": ["zoom.noInteractionMoments", "zoom.tryRecording"],
	"no-slots": ["zoom.noAutoZoomSlots", "zoom.dwellPointsOverlap"],
} as const;
function resolveEmptyZoomMessage(
	status: Exclude<InteractionZoomSuggestionResult["status"], "ok">,
	hasInputTelemetry: boolean,
) {
	if (status === "no-telemetry" && !hasInputTelemetry) {
		return ["zoom.noTelemetry", "zoom.recordFirst"] as const;
	}
	return emptyMessage[status];
}
function generateSuggestions(
	params: Parameters<typeof buildInteractionZoomSuggestions>[0],
	frames: SmartZoomInputs["frameSampler"],
	signal: AbortSignal,
) {
	if (frames && !params.telemetryExtras?.dirtyRects?.length) {
		const owned = typeof frames === "function";
		const sampler = owned ? frames(signal) : frames;
		if (sampler) {
			return buildSmartAutoZoomSuggestions({
				...params,
				frameSampler: sampler,
				signal,
			}).finally(() => {
				if (owned) sampler.dispose?.();
			});
		}
	}
	return buildInteractionZoomSuggestions(params);
}
export function useTimelineZoomActions({
	timeline,
	regions,
	cursorTelemetry,
	options,
	autoSuggestZoomsTrigger,
	onAutoSuggestZoomsConsumed,
	onZoomAdded,
	onZoomSuggested,
	...inputs
}: UseTimelineZoomActionsParams) {
	const { videoDuration, totalMs, getCurrentTimeMs } = timeline;
	const { zoom: zoomRegions, clip: clipRegions } = regions;
	const { disableAutoSuggestedZooms } = options;
	const t = useScopedT("timeline");
	const defaultRegionDurationMs = useMemo(() => Math.min(1000, totalMs), [totalMs]);

	const canPlaceZoomAtMs = useCallback(
		(startMs: number) => {
			if (!videoDuration || videoDuration === 0 || totalMs === 0) {
				return false;
			}

			const defaultDuration = Math.min(defaultRegionDurationMs, totalMs);
			if (defaultDuration <= 0) {
				return false;
			}

			const startPos = Math.max(0, Math.min(startMs, totalMs));
			const activeClip =
				clipRegions.length === 0
					? { startMs: 0, endMs: totalMs }
					: findClipBoundsForTime(startPos, clipRegions);
			if (!activeClip) {
				return false;
			}

			const sorted = [...zoomRegions].sort((a, b) => a.startMs - b.startMs);
			const nextRegion = sorted.find((region) => region.startMs > startPos);
			const gapToNextClipEdge = activeClip.endMs - startPos;
			const gapToNextRegion = nextRegion ? nextRegion.startMs - startPos : gapToNextClipEdge;
			const availableDuration = Math.min(gapToNextClipEdge, gapToNextRegion);

			const isOverlapping = sorted.some(
				(region) => startPos >= region.startMs && startPos < region.endMs,
			);

			return !isOverlapping && availableDuration >= defaultDuration;
		},
		[videoDuration, totalMs, defaultRegionDurationMs, clipRegions, zoomRegions],
	);

	const addZoomAtMs = useCallback(
		(startMs: number) => {
			if (!videoDuration || videoDuration === 0 || totalMs === 0) {
				return;
			}

			const defaultDuration = Math.min(defaultRegionDurationMs, totalMs);
			if (defaultDuration <= 0) {
				return;
			}

			const startPos = Math.max(0, Math.min(startMs, totalMs));
			if (!canPlaceZoomAtMs(startPos)) {
				timelineNotifications.error(t("zoom.cannotPlace"), t("zoom.existsOrNoSpace"));
				return;
			}

			onZoomAdded({ start: startPos, end: startPos + defaultDuration });
		},
		[videoDuration, totalMs, defaultRegionDurationMs, canPlaceZoomAtMs, onZoomAdded, t],
	);

	const handleAddZoom = useCallback(() => {
		if (!videoDuration || videoDuration === 0 || totalMs === 0) {
			return;
		}

		addZoomAtMs(getCurrentTimeMs());
	}, [videoDuration, totalMs, getCurrentTimeMs, addZoomAtMs]);

	const context = useContext(TimelineSmartZoomContext);
	const { keystrokeEvents, telemetryExtras, autoZoomPreset, frameSampler, onReplaceAutoZooms } = {
		...context,
		...inputs,
	};
	const { loadTelemetryExtras } = context;
	const runId = useRef(0);
	const activeController = useRef<AbortController | null>(null);
	const committedHandler = useRef<((opts?: boolean | SuggestZoomsOptions) => void) | null>(null);
	const finish = useCallback(
		(result: InteractionZoomSuggestionResult, opts: SuggestZoomsOptions) => {
			const { suggestions, status } = result;
			if (
				status !== "ok" &&
				!(opts.replaceAuto && onReplaceAutoZooms && status !== "no-telemetry")
			) {
				const [title, detail] = resolveEmptyZoomMessage(
					status,
					cursorTelemetry.length > 0 || Boolean(keystrokeEvents?.length),
				);
				if (!opts.quiet) timelineNotifications.info(t(title), t(detail));
				return;
			}
			if (opts.replaceAuto && onReplaceAutoZooms) onReplaceAutoZooms(suggestions);
			else
				for (const s of suggestions)
					onZoomSuggested?.({ start: s.start, end: s.end }, s.focus, s);
			const count = suggestions.length;
			const key =
				opts.replaceAuto && onReplaceAutoZooms
					? "zoom.regenerated"
					: count === 1
						? "zoom.addedSuggestionsOne"
						: "zoom.addedSuggestionsMany";
			timelineNotifications.success(t(key, undefined, { count }));
		},
		[cursorTelemetry.length, keystrokeEvents?.length, onZoomSuggested, onReplaceAutoZooms, t],
	);
	const handleSuggestZooms = useCallback(
		(quietOrOptions?: boolean | SuggestZoomsOptions): void | Promise<void> => {
			const opts =
				typeof quietOrOptions === "boolean"
					? { quiet: quietOrOptions }
					: (quietOrOptions ?? {});
			if (
				!videoDuration ||
				totalMs <= 0 ||
				(quietOrOptions === true && disableAutoSuggestedZooms)
			)
				return;
			if (!onZoomSuggested && !(opts.replaceAuto && onReplaceAutoZooms)) {
				timelineNotifications.error(t("zoom.suggestHandlerUnavailable"));
				return;
			}
			activeController.current?.abort();
			const controller = new AbortController();
			activeController.current = controller;
			const run = ++runId.current;
			const params = {
				cursorTelemetry,
				totalMs,
				defaultDurationMs: defaultRegionDurationMs,
				clipRegions,
				keystrokeEvents,
				telemetryExtras,
				preset: opts.preset ?? autoZoomPreset,
				reservedSpans: zoomRegions
					.filter((r) => !opts.replaceAuto || !isAutoZoomRegion(r))
					.map((r) => ({ start: r.startMs, end: r.endMs })),
			};
			const current = () =>
				!controller.signal.aborted &&
				run === runId.current &&
				committedHandler.current === handleSuggestZooms;
			const apply = (result: InteractionZoomSuggestionResult) => {
				if (current()) finish(result, opts);
			};
			if (!telemetryExtras && loadTelemetryExtras) {
				return loadTelemetryExtras().then(async (extras) => {
					if (current())
						apply(
							await generateSuggestions(
								{ ...params, telemetryExtras: extras },
								frameSampler,
								controller.signal,
							),
						);
				});
			}
			const result = generateSuggestions(params, frameSampler, controller.signal);
			if (result instanceof Promise) return result.then(apply);
			finish(result, opts);
		},
		[
			videoDuration,
			totalMs,
			disableAutoSuggestedZooms,
			onZoomSuggested,
			onReplaceAutoZooms,
			t,
			cursorTelemetry,
			defaultRegionDurationMs,
			clipRegions,
			keystrokeEvents,
			telemetryExtras,
			autoZoomPreset,
			zoomRegions,
			frameSampler,
			loadTelemetryExtras,
			finish,
		],
	);
	// Discard an in-flight decode when its source, edit, or destination changes.
	useLayoutEffect(() => {
		committedHandler.current = handleSuggestZooms;
		return () => {
			committedHandler.current = null;
			activeController.current?.abort();
			activeController.current = null;
		};
	}, [handleSuggestZooms]);
	const handleRegenerateAutoZooms = useCallback(
		(opts?: Pick<SuggestZoomsOptions, "preset" | "quiet">) =>
			handleSuggestZooms({ ...opts, replaceAuto: true }),
		[handleSuggestZooms],
	);

	useEffect(() => {
		if (autoSuggestZoomsTrigger <= 0) {
			return;
		}

		onAutoSuggestZoomsConsumed?.();
		handleSuggestZooms(true);
	}, [autoSuggestZoomsTrigger, handleSuggestZooms, onAutoSuggestZoomsConsumed]);

	return {
		defaultRegionDurationMs,
		canPlaceZoomAtMs,
		addZoomAtMs,
		handleRegenerateAutoZooms,
		handleAddZoom,
		handleSuggestZooms,
	};
}
