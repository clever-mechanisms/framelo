import { getLocalMediaServerPath } from "@/lib/localMediaUrl";
import type { EditTimeline } from "@/lib/scene/editTimeline";
import {
	type AnnotationRegion,
	DEFAULT_ANNOTATION_POSITION,
	DEFAULT_ANNOTATION_SIZE,
	DEFAULT_ANNOTATION_STYLE,
	DEFAULT_FIGURE_DATA,
} from "@/lib/scene/model/annotations";
import { type AudioRegion, clampAudioFadeMs } from "@/lib/scene/model/audioTypes";
import {
	type AutoCaptionAnimation,
	type AutoCaptionSettings,
	type CaptionCue,
	type CaptionCueWord,
	type CaptionFontWeight,
	type CaptionHighlightMode,
	type CaptionVerticalPosition,
	DEFAULT_AUTO_CAPTION_SETTINGS,
	getDefaultCaptionFontFamily,
} from "@/lib/scene/model/captions";
import type { ClipRegion, TrimRegion } from "@/lib/scene/model/clips";
import { DEFAULT_PLAYBACK_SPEED, type SpeedRegion } from "@/lib/scene/model/speed";
import { DEFAULT_ZOOM_DEPTH, type ZoomRegion } from "@/lib/scene/model/zoom";
import {
	type SceneProjectFields,
	sceneSettingsToProjectFields,
} from "@/lib/scene/sceneProjectFields";
import { DEFAULT_BORDER_RADIUS_PERCENT, normalizeSceneSettings } from "@/lib/scene/sceneSettings";
import {
	booleanOr,
	clamp,
	clampedOr,
	finiteOr,
	isFiniteNumber,
	normalizeHexColor,
} from "@/lib/valueNormalization";
import { normalizeMicNoiseRemoval } from "@/lib/voiceCleanup";
import { ASPECT_RATIOS, type AspectRatio, isCustomAspectRatio } from "@/utils/aspectRatioUtils";
import type { ProjectFileEnvelope } from "../../../shared/domain/projectPreview";
import { closeClipGaps, resequenceClips } from "../scene/model/clipSequence";
import { foldLegacySpeedRegions } from "../scene/model/speedMigration";
import { normalizeAnnotationTextFx } from "../scene/textFx/textFx";
import { normalizeAnnotationMaskField } from "./annotationMaskPersistence";

const PROJECT_VERSION = 2;

export { DEFAULT_BORDER_RADIUS_PERCENT } from "@/lib/scene/sceneSettings";

const LEGACY_BORDER_RADIUS_REFERENCE_PX = 1080;

export function legacyBorderRadiusPixelsToPercent(value: number): number {
	return (value / LEGACY_BORDER_RADIUS_REFERENCE_PX) * 100;
}

/**
 * A project's editor state: the scene fields under their flat on-disk keys
 * (`SceneProjectFields`; the editor groups them into `SceneSettings`), the edit under the
 * timeline's own keys (`EditTimeline`) and the canvas aspect ratio. Absent in older files:
 * the clips (the trims stand for them), the recorded-audio settings and "Clean up voice".
 */
export interface ProjectEditorState extends SceneProjectFields, EditTimeline {
	/** Older files may hold these; the editor neither reads nor writes them. */
	autoFullTrackClipId?: string | null;
	autoFullTrackClipEndMs?: number | null;
	aspectRatio: AspectRatio;
}

export interface EditorProjectData {
	version: number;
	projectId?: string;
	videoPath: string;
	editor: Partial<ProjectEditorState>;
}

type PersistedDevMotionBlurSettings = {
	zoomMotionBlurTuning?: unknown;
};

export function stripPersistedDevMotionBlurSettings<T extends PersistedDevMotionBlurSettings>(
	editor: T,
): Omit<T, keyof PersistedDevMotionBlurSettings> {
	const { zoomMotionBlurTuning: _zoomMotionBlurTuning, ...persistedEditor } = editor;

	return persistedEditor;
}

function normalizeAutoCaptionAnimation(
	value: unknown,
	fallback: AutoCaptionAnimation,
): AutoCaptionAnimation {
	return value === "none" || value === "fade" || value === "rise" || value === "pop"
		? value
		: fallback;
}

function normalizeCaptionFontWeight(
	value: unknown,
	fallback: CaptionFontWeight,
): CaptionFontWeight {
	return value === 400 || value === 600 || value === 700 || value === 800 ? value : fallback;
}

function normalizeCaptionVerticalPosition(
	value: unknown,
	fallback: CaptionVerticalPosition,
): CaptionVerticalPosition {
	return value === "bottom" || value === "middle" || value === "top" ? value : fallback;
}

function normalizeCaptionHighlightMode(
	value: unknown,
	fallback: CaptionHighlightMode,
): CaptionHighlightMode {
	return value === "none" || value === "color" || value === "pill" || value === "scale"
		? value
		: fallback;
}

function isFileUrl(value: string): boolean {
	return /^file:\/\//i.test(value);
}

function encodePathSegments(pathname: string): string {
	return pathname
		.split("/")
		.map((segment) => (segment ? encodeURIComponent(segment) : ""))
		.join("/");
}

export function toFileUrl(filePath: string): string {
	const absolutePath = filePath.startsWith("/") ? filePath : `/${filePath}`;
	return `file://${encodePathSegments(absolutePath)}`;
}

export function fromFileUrl(fileUrl: string): string {
	const value = fileUrl.trim();
	const serverPath = getLocalMediaServerPath(value);
	if (serverPath) return serverPath;
	if (!isFileUrl(value)) {
		return fileUrl;
	}

	try {
		return decodeURIComponent(new URL(value).pathname);
	} catch {
		const rawFallbackPath = value.replace(/^file:\/\//i, "");
		try {
			return decodeURIComponent(rawFallbackPath);
		} catch {
			// Keep raw best-effort path if percent decoding fails.
			return rawFallbackPath;
		}
	}
}

/**
 * Resolve a local file path to a URL the `<video>` element can load.
 *
 * Prefers the `framelo-media:` protocol (works regardless of Chromium's `file://`
 * restrictions).  Falls back to a `file://` URL if the
 * main process refuses the path.
 */
export async function resolveVideoUrl(sourcePath: string): Promise<string> {
	const trimmedSourcePath = fromFileUrl(sourcePath.trim());
	if (/^(?:https?:|blob:|data:)/i.test(trimmedSourcePath)) {
		return trimmedSourcePath;
	}
	const localPath = fromFileUrl(trimmedSourcePath);
	try {
		const result = await window.electronAPI.getLocalMediaUrl(localPath);
		if (result.success) {
			return result.url;
		}
	} catch {
		// Media URL unavailable — fall through to file:// URL.
	}
	return toFileUrl(localPath);
}

/**
 * The URL the webcam is shown from, in the preview and in exports: `resolvedUrl` when the
 * editor already resolved `sourcePath`, otherwise resolved now the same way. Null without one.
 */
export async function resolveWebcamVideoUrl(
	sourcePath: string | null | undefined,
	resolvedUrl: string | null = null,
): Promise<string | null> {
	if (!sourcePath) return null;
	return resolvedUrl ?? resolveVideoUrl(sourcePath);
}

export function validateProjectData(candidate: unknown): candidate is EditorProjectData {
	if (!candidate || typeof candidate !== "object") return false;
	const project = candidate as Partial<EditorProjectData>;
	if (typeof project.version !== "number") return false;
	if (project.projectId !== undefined && typeof project.projectId !== "string") return false;
	if (typeof project.videoPath !== "string" || !project.videoPath) return false;
	if (!project.editor || typeof project.editor !== "object") return false;
	return true;
}

function optionalString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function hasText(value: unknown): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

function optionalSourceMs(value: unknown): number | undefined {
	return isFiniteNumber(value) ? Math.max(0, Math.round(value)) : undefined;
}

function normalizeTrackIndex(value: unknown): number {
	return isFiniteNumber(value) ? Math.max(0, Math.floor(value)) : 0;
}

/** Whole-millisecond start and end, end after start; a missing end lasts one second. */
function normalizeSpan(region: { startMs?: unknown; endMs?: unknown }): {
	startMs: number;
	endMs: number;
} {
	const rawStart = isFiniteNumber(region.startMs) ? Math.round(region.startMs) : 0;
	const rawEnd = isFiniteNumber(region.endMs) ? Math.round(region.endMs) : rawStart + 1000;
	const startMs = Math.max(0, Math.min(rawStart, rawEnd));
	return { startMs, endMs: Math.max(startMs + 1, rawEnd) };
}

/** The entries of a persisted list that carry a string id, each normalized. Not an array: none. */
function normalizeIdentifiedList<T extends { id: string }, R>(
	value: T[] | undefined,
	normalize: (item: T, index: number) => R,
): R[] {
	if (!Array.isArray(value)) return [];
	return value
		.filter((item): item is T => Boolean(item && typeof item.id === "string"))
		.map((item, index) => normalize(item, index));
}

const ZOOM_DEPTHS: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, 6]);
const ZOOM_OUTCOMES = new Set([
	"none",
	"localNearClick",
	"localRemoteResult",
	"fullScreenTransition",
]);

function normalizeZoomTargetRect(rect: ZoomRegion["targetRect"]): ZoomRegion["targetRect"] {
	if (!rect) return undefined;
	const x = clamp(finiteOr(rect.x, 0), 0, 1);
	const y = clamp(finiteOr(rect.y, 0), 0, 1);
	const width = clamp(finiteOr(rect.width, 0), 0, 1 - x);
	const height = clamp(finiteOr(rect.height, 0), 0, 1 - y);
	return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

function normalizeZoomRegion(region: ZoomRegion): ZoomRegion {
	const scale = isFiniteNumber(region.scale) ? clamp(region.scale, 1.1, 5) : undefined;
	const source =
		region.source === "manual" || region.source === "auto" ? region.source : undefined;
	const visualOutcome =
		region.visualOutcome && ZOOM_OUTCOMES.has(region.visualOutcome)
			? region.visualOutcome
			: undefined;
	return {
		id: region.id,
		...normalizeSpan(region),
		depth: ZOOM_DEPTHS.has(region.depth) ? region.depth : DEFAULT_ZOOM_DEPTH,
		...(scale !== undefined ? { scale } : {}),
		focus: {
			cx: clamp(finiteOr(region.focus?.cx, 0.5), 0, 1),
			cy: clamp(finiteOr(region.focus?.cy, 0.5), 0, 1),
		},
		mode: region.mode === "auto" || region.mode === "manual" ? region.mode : undefined,
		...(source ? { source } : {}),
		...(visualOutcome ? { visualOutcome } : {}),
		...(region.targetRect ? { targetRect: normalizeZoomTargetRect(region.targetRect) } : {}),
	};
}

function normalizeTrimRegion(region: TrimRegion): TrimRegion {
	return { id: region.id, ...normalizeSpan(region) };
}

function normalizeClipRegion(region: ClipRegion): ClipRegion {
	const { startMs, endMs } = normalizeSpan(region);
	const sourceStartMs = optionalSourceMs(region.sourceStartMs);
	let sourceMinMs = optionalSourceMs(region.sourceMinMs);
	let sourceMaxMs = optionalSourceMs(region.sourceMaxMs);
	if (
		sourceMaxMs !== undefined &&
		sourceMaxMs < Math.max(sourceMinMs ?? 0, sourceStartMs ?? startMs)
	) {
		sourceMinMs = undefined;
		sourceMaxMs = undefined;
	}
	return {
		id: region.id,
		startMs,
		endMs,
		sourceStartMs,
		sourceMinMs,
		sourceMaxMs,
		speed: isFiniteNumber(region.speed) && region.speed > 0 ? region.speed : 1,
		muted: booleanOr(region.muted, false),
		showSourceAudio: booleanOr(region.showSourceAudio, false),
	};
}

const PERSISTED_SPEEDS: ReadonlySet<number> = new Set([0.25, 0.5, 0.75, 1.25, 1.5, 1.75, 2]);

function normalizeSpeedRegion(region: SpeedRegion): SpeedRegion {
	return {
		id: region.id,
		...normalizeSpan(region),
		speed: PERSISTED_SPEEDS.has(region.speed) ? region.speed : DEFAULT_PLAYBACK_SPEED,
	};
}

function normalizeAnnotationType(type: unknown): AnnotationRegion["type"] {
	return type === "image" || type === "figure" || type === "blur" ? type : "text";
}

function normalizeAnnotationRegion(region: AnnotationRegion, index: number): AnnotationRegion {
	const textFx = normalizeAnnotationTextFx(region.textFx);
	return {
		id: region.id,
		...normalizeSpan(region),
		type: normalizeAnnotationType(region.type),
		content: typeof region.content === "string" ? region.content : "",
		textContent: optionalString(region.textContent),
		imageContent: optionalString(region.imageContent),
		position: {
			x: finiteOr(region.position?.x, DEFAULT_ANNOTATION_POSITION.x),
			y: finiteOr(region.position?.y, DEFAULT_ANNOTATION_POSITION.y),
		},
		size: {
			width: clamp(finiteOr(region.size?.width, DEFAULT_ANNOTATION_SIZE.width), 1, 10000),
			height: clamp(finiteOr(region.size?.height, DEFAULT_ANNOTATION_SIZE.height), 1, 10000),
		},
		style: {
			...DEFAULT_ANNOTATION_STYLE,
			...(region.style && typeof region.style === "object" ? region.style : {}),
		},
		zIndex: finiteOr(region.zIndex, index + 1),
		figureData: region.figureData
			? {
					...DEFAULT_FIGURE_DATA,
					...region.figureData,
				}
			: undefined,
		blurIntensity: clampedOr(region.blurIntensity, 1, 100, 20),
		blurColor: optionalString(region.blurColor),
		...normalizeAnnotationMaskField(region.mask),
		trackIndex: normalizeTrackIndex(region.trackIndex),
		...(textFx ? { textFx } : {}),
	};
}

function normalizeAudioRegion(region: AudioRegion): AudioRegion {
	const fadeInMs = clampAudioFadeMs(region.fadeInMs);
	const fadeOutMs = clampAudioFadeMs(region.fadeOutMs);
	return {
		id: region.id,
		...normalizeSpan(region),
		audioPath: typeof region.audioPath === "string" ? region.audioPath : "",
		volume: clampedOr(region.volume, 0, 1, 1),
		normalize: Boolean(region.normalize),
		...(fadeInMs > 0 ? { fadeInMs } : {}),
		...(fadeOutMs > 0 ? { fadeOutMs } : {}),
		trackIndex: normalizeTrackIndex(region.trackIndex),
	};
}

function normalizeCaptionWord(
	word: CaptionCueWord,
	startMs: number,
	endMs: number,
): CaptionCueWord {
	const rawWordStart = isFiniteNumber(word.startMs) ? Math.round(word.startMs) : startMs;
	const rawWordEnd = isFiniteNumber(word.endMs) ? Math.round(word.endMs) : rawWordStart + 1;
	const normalizedWordStart = clamp(rawWordStart, startMs, endMs - 1);
	return {
		text: word.text.trim(),
		startMs: normalizedWordStart,
		endMs: clamp(rawWordEnd, normalizedWordStart + 1, endMs),
		...(word.leadingSpace ? { leadingSpace: true } : {}),
	};
}

function normalizeCaptionCue(cue: CaptionCue): CaptionCue {
	const { startMs, endMs } = normalizeSpan(cue);
	const words = Array.isArray(cue.words)
		? cue.words
				.filter((word): word is CaptionCueWord =>
					Boolean(word && typeof word.text === "string"),
				)
				.map((word) => normalizeCaptionWord(word, startMs, endMs))
				.filter((word) => word.text.length > 0)
		: [];
	return {
		id: cue.id,
		startMs,
		endMs,
		text: typeof cue.text === "string" ? cue.text.trim() : "",
		...(words.length > 0 ? { words } : {}),
		...(typeof cue.language === "string" && /^[a-z]{2,3}$/i.test(cue.language)
			? { language: cue.language.toLowerCase() }
			: {}),
	};
}

function normalizeAutoCaptionSettings(
	value: Partial<AutoCaptionSettings> | undefined,
): AutoCaptionSettings {
	const raw: Partial<AutoCaptionSettings> = value && typeof value === "object" ? value : {};
	const defaults = DEFAULT_AUTO_CAPTION_SETTINGS;
	return {
		enabled: booleanOr(raw.enabled, defaults.enabled),
		timelineQuickAdd: booleanOr(raw.timelineQuickAdd, defaults.timelineQuickAdd),
		language: hasText(raw.language) ? raw.language.trim() : defaults.language,
		fontFamily: hasText(raw.fontFamily) ? raw.fontFamily.trim() : getDefaultCaptionFontFamily(),
		fontSize: clampedOr(raw.fontSize, 16, 72, defaults.fontSize),
		fontWeight: normalizeCaptionFontWeight(raw.fontWeight, defaults.fontWeight),
		bottomOffset: clampedOr(raw.bottomOffset, 0, 30, defaults.bottomOffset),
		verticalPosition: normalizeCaptionVerticalPosition(
			raw.verticalPosition,
			defaults.verticalPosition,
		),
		maxWidth: clampedOr(raw.maxWidth, 40, 95, defaults.maxWidth),
		maxRows: isFiniteNumber(raw.maxRows)
			? clamp(Math.round(raw.maxRows), 1, 4)
			: defaults.maxRows,
		animationStyle: normalizeAutoCaptionAnimation(raw.animationStyle, defaults.animationStyle),
		boxRadius: clampedOr(raw.boxRadius, 0, 40, defaults.boxRadius),
		textColor: hasText(raw.textColor) ? raw.textColor : defaults.textColor,
		inactiveTextColor: hasText(raw.inactiveTextColor)
			? raw.inactiveTextColor
			: defaults.inactiveTextColor,
		activeTextColor: normalizeHexColor(raw.activeTextColor, defaults.activeTextColor),
		backgroundColor: normalizeHexColor(raw.backgroundColor, defaults.backgroundColor),
		backgroundOpacity: clampedOr(raw.backgroundOpacity, 0, 1, defaults.backgroundOpacity),
		strokeWidth: clampedOr(raw.strokeWidth, 0, 6, defaults.strokeWidth),
		strokeColor: normalizeHexColor(raw.strokeColor, defaults.strokeColor),
		textShadow: booleanOr(raw.textShadow, defaults.textShadow),
		uppercase: booleanOr(raw.uppercase, defaults.uppercase),
		highlightMode: normalizeCaptionHighlightMode(raw.highlightMode, defaults.highlightMode),
		highlightColor: normalizeHexColor(raw.highlightColor, defaults.highlightColor),
	};
}

const VALID_ASPECT_RATIOS: ReadonlySet<string> = new Set<AspectRatio>(ASPECT_RATIOS);

function normalizeAspectRatio(value: AspectRatio | undefined): AspectRatio {
	if (typeof value !== "string") return "16:9";
	return VALID_ASPECT_RATIOS.has(value) || isCustomAspectRatio(value) ? value : "16:9";
}

function objectOrEmpty<T extends object>(value: T | undefined): T | Record<string, never> {
	return value && typeof value === "object" ? value : {};
}

export function normalizeProjectEditor(editor: Partial<ProjectEditorState>): ProjectEditorState {
	const normalizedClipRegions = normalizeIdentifiedList(editor.clipRegions, normalizeClipRegion);
	const anchored = {
		zoomRegions: normalizeIdentifiedList(editor.zoomRegions, normalizeZoomRegion),
		annotationRegions: normalizeIdentifiedList(
			editor.annotationRegions,
			normalizeAnnotationRegion,
		),
		audioRegions: normalizeIdentifiedList(editor.audioRegions, normalizeAudioRegion),
	};

	// Migrate before applying editor state, so loaded history and the saved baseline
	// both begin with the same canonical sequence rather than recording a repair edit.
	const sequenceClips = closeClipGaps(normalizedClipRegions);
	const sequence = sequenceClips.some((clip, index) => clip !== normalizedClipRegions[index])
		? resequenceClips(anchored, normalizedClipRegions, sequenceClips)
		: { ...anchored, clipRegions: sequenceClips };

	return {
		...sceneSettingsToProjectFields(normalizeSceneSettings(editor)),
		zoomRegions: sequence.zoomRegions,
		trimRegions: normalizeIdentifiedList(editor.trimRegions, normalizeTrimRegion),
		clipRegions: sequence.clipRegions,
		autoFullTrackClipId:
			typeof editor.autoFullTrackClipId === "string" ? editor.autoFullTrackClipId : null,
		autoFullTrackClipEndMs: isFiniteNumber(editor.autoFullTrackClipEndMs)
			? Math.round(editor.autoFullTrackClipEndMs)
			: null,
		speedRegions: normalizeIdentifiedList(editor.speedRegions, normalizeSpeedRegion),
		annotationRegions: sequence.annotationRegions,
		audioRegions: sequence.audioRegions,
		autoCaptions: normalizeIdentifiedList(editor.autoCaptions, normalizeCaptionCue).filter(
			(cue) => cue.text.length > 0,
		),
		autoCaptionSettings: normalizeAutoCaptionSettings(editor.autoCaptionSettings),
		sourceAudioTrackSettingsByClip: objectOrEmpty(editor.sourceAudioTrackSettingsByClip),
		defaultSourceAudioTrackSettings: objectOrEmpty(editor.defaultSourceAudioTrackSettings),
		micNoiseRemoval: normalizeMicNoiseRemoval(editor.micNoiseRemoval),
		aspectRatio: normalizeAspectRatio(editor.aspectRatio),
	};
}

/** Version 1 projects stored corner radii in pixels at 1080p; 0 meant the default radius. */
function migrateLegacyBorderRadius(
	version: number,
	borderRadius: number | undefined,
): number | undefined {
	const isLegacy = version < 2;
	if (!isLegacy || typeof borderRadius !== "number") return borderRadius;
	if (borderRadius === 0) return DEFAULT_BORDER_RADIUS_PERCENT;
	return legacyBorderRadiusPixelsToPercent(borderRadius);
}

/**
 * A loaded project's editor state as the editor opens it: the developer blur tuning is dropped,
 * version 1 corner radii (pixels at 1080p) become percentages, and any legacy `speedRegions`
 * are folded into `clip.speed` so clips remain the single source of truth for speed.
 */
export function normalizeLoadedProjectEditor(
	project: EditorProjectData | ProjectFileEnvelope,
): ProjectEditorState {
	const persistedEditor = stripPersistedDevMotionBlurSettings(
		(project.editor ?? {}) as Partial<ProjectEditorState> & PersistedDevMotionBlurSettings,
	);
	const normalized = normalizeProjectEditor({
		...persistedEditor,
		borderRadius: migrateLegacyBorderRadius(project.version, persistedEditor.borderRadius),
	});
	if (normalized.clipRegions.length === 0 || normalized.speedRegions.length === 0) {
		return normalized;
	}
	const folded = foldLegacySpeedRegions(
		{
			zoomRegions: normalized.zoomRegions,
			annotationRegions: normalized.annotationRegions,
			audioRegions: normalized.audioRegions,
		},
		normalized.clipRegions,
		normalized.speedRegions,
	);
	let sourceAudioTrackSettingsByClip = normalized.sourceAudioTrackSettingsByClip;
	if (folded.clipIdOrigins.length > 0) {
		sourceAudioTrackSettingsByClip = { ...sourceAudioTrackSettingsByClip };
		for (const [newId, originId] of folded.clipIdOrigins) {
			if (sourceAudioTrackSettingsByClip[originId]) {
				sourceAudioTrackSettingsByClip[newId] = sourceAudioTrackSettingsByClip[originId];
			}
		}
	}
	return {
		...normalized,
		clipRegions: folded.clipRegions,
		zoomRegions: folded.zoomRegions,
		annotationRegions: folded.annotationRegions,
		audioRegions: folded.audioRegions,
		speedRegions: folded.speedRegions,
		sourceAudioTrackSettingsByClip,
	};
}

export function createProjectData(
	videoPath: string,
	editor: Partial<ProjectEditorState>,
	projectId?: string | null,
): EditorProjectData {
	return {
		version: PROJECT_VERSION,
		...(typeof projectId === "string" && projectId.trim().length > 0 ? { projectId } : {}),
		videoPath,
		editor: stripProjectUserPreferences(editor),
	};
}

// Older project files may contain app preferences. Never write or compare them as edits.
export function stripProjectUserPreferences<T extends object>(editor: T): T {
	const result = { ...editor };
	for (const key of [
		"exportEncodingMode",
		"exportBackendPreference",
		"exportPipelineModel",
		"exportQuality",
		"mp4FrameRate",
		"exportFormat",
		"gifFrameRate",
		"gifLoop",
		"gifSizePreset",
		"gifExportFrameRate",
		"gifExportSize",
		"publishDestination",
		"includeCaptionSidecar",
		"whisperExecutablePath",
		"whisperModelPath",
	]) {
		delete (result as Record<string, unknown>)[key];
	}
	return result;
}
