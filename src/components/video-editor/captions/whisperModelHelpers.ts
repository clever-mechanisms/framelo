import { type CaptionCue, filterExportableCaptionCues } from "@/lib/scene/model/captions";
import type { ClipRegion } from "@/lib/scene/model/clips";
import type {
	WhisperModelDeleteTarget,
	WhisperModelId,
	WhisperModelStatusEntry,
	WhisperModelsStatusResult,
} from "../../../../shared/ipc/types";
import { projectCaptionCues } from "./captionTimeline";

export const DEFAULT_WHISPER_MODEL_ID: WhisperModelId = "large-v3-turbo-q5_0";

export const FALLBACK_WHISPER_MODELS: readonly WhisperModelStatusEntry[] = [
	{
		id: "small-q5_1",
		tier: "fast",
		fileName: "ggml-small-q5_1.bin",
		sizeBytes: 190_085_487,
		exists: false,
		path: "",
	},
	{
		id: "large-v3-turbo-q5_0",
		tier: "recommended",
		fileName: "ggml-large-v3-turbo-q5_0.bin",
		sizeBytes: 574_041_195,
		exists: false,
		path: "",
		recommended: true,
	},
	{
		id: "large-v3-turbo-q8_0",
		tier: "best",
		fileName: "ggml-large-v3-turbo-q8_0.bin",
		sizeBytes: 874_188_075,
		exists: false,
		path: "",
	},
];

export function projectExportableCaptionCues(
	autoCaptions: readonly CaptionCue[],
	clips: readonly ClipRegion[],
): Array<{ startMs: number; endMs: number; text: string }> {
	return filterExportableCaptionCues(projectCaptionCues([...autoCaptions], [...clips]));
}

function buildModelsFromStatus(result: WhisperModelsStatusResult): WhisperModelStatusEntry[] {
	if (Array.isArray(result.models) && result.models.length > 0) return result.models;
	return FALLBACK_WHISPER_MODELS.map((entry) =>
		entry.id === DEFAULT_WHISPER_MODEL_ID
			? { ...entry, exists: Boolean(result.exists), path: result.path ?? "" }
			: { ...entry },
	);
}

export function markModelStatus(
	models: WhisperModelStatusEntry[],
	id: WhisperModelId,
	exists: boolean,
	path?: string | null,
): WhisperModelStatusEntry[] {
	return models.map((entry) =>
		entry.id === id ? { ...entry, exists, ...(path ? { path } : {}) } : entry,
	);
}

export function suggestedSubtitleName(sourcePath: string | null): string | undefined {
	const base = sourcePath?.split(/[\\/]/).pop()?.trim();
	return base ? base.replace(/\.[^.]+$/, "") || undefined : undefined;
}

export function resolveWhisperModelsStatusUpdate(result: WhisperModelsStatusResult) {
	const models = buildModelsFromStatus(result);
	const legacySmallModel = result.legacySmallModel?.exists ? result.legacySmallModel : null;
	const managed = new Set([
		...models.map((entry) => entry.path).filter(Boolean),
		...(legacySmallModel ? [legacySmallModel.path] : []),
	]);
	const existing = new Set([
		...models.filter((entry) => entry.exists).map((entry) => entry.path),
		...(legacySmallModel ? [legacySmallModel.path] : []),
	]);
	const downloadedPath = result.exists && result.path ? result.path : null;
	const activeModelId = downloadedPath
		? (models.find((entry) => entry.path === downloadedPath)?.id ?? null)
		: null;
	const resolvePath = (cur: string | null): string | null => {
		if (downloadedPath) {
			return cur && (!managed.has(cur) || existing.has(cur)) ? cur : downloadedPath;
		}
		return cur && (cur === result.path || managed.has(cur)) ? null : cur;
	};
	return { models, legacySmallModel, downloadedPath, activeModelId, resolvePath };
}

function hasActiveValidWhisperModel(
	activePath: string | null,
	models: readonly WhisperModelStatusEntry[],
	legacy: { exists: boolean; path: string } | null,
): boolean {
	if (!activePath) return false;
	const matchedModel = models.find((entry) => entry.path && entry.path === activePath);
	if (matchedModel) return matchedModel.exists;
	if (legacy && legacy.path === activePath) return legacy.exists;
	return true;
}

export function shouldAdoptCompletedWhisperModel(
	completedModelId: WhisperModelId,
	state: {
		selectedTarget: WhisperModelDeleteTarget | "custom";
		selectedModelId: WhisperModelId;
		whisperModelPath: string | null;
		whisperModels: readonly WhisperModelStatusEntry[];
		legacySmallModel: { exists: boolean; path: string } | null;
	},
): boolean {
	if (state.selectedTarget === completedModelId && state.selectedModelId === completedModelId) {
		return true;
	}
	return !hasActiveValidWhisperModel(
		state.whisperModelPath,
		state.whisperModels,
		state.legacySmallModel,
	);
}

export function resolveAfterDelete(
	models: WhisperModelStatusEntry[],
	legacy: { exists: boolean; path: string } | null,
	target: WhisperModelDeleteTarget,
) {
	const deletedPath =
		target === "legacy-small"
			? legacy?.path
			: models.find((entry) => entry.id === target)?.path;
	const remaining = models.find(
		(entry) => entry.exists && entry.id !== target && entry.path !== deletedPath,
	);
	const fallbackPath =
		remaining?.path ?? (target !== "legacy-small" && legacy?.exists ? legacy.path : null);
	return { deletedPath, fallbackPath };
}
