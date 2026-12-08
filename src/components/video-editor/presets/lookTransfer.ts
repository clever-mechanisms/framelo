import { COLOR_GRADE_RANGES, type ColorGradeValueKey } from "@/lib/scene/frame/colorGrade";
import {
	FRAME_BORDER_WIDTH_MAX,
	FRAME_BORDER_WIDTH_MIN,
	FRAME_SHADOW_DETAIL_MAX,
} from "@/lib/scene/frame/frameStyle";
import { ADVANCED_VERTICAL_PADDING_MAX } from "@/lib/scene/model/framing";
import { isFiniteNumber } from "@/lib/valueNormalization";
import {
	type EditorPreset,
	type EditorPresetSnapshot,
	normalizeEditorPresetSnapshot,
	normalizePresetName,
} from "./editorPreferences";

export const FRAMELO_LOOK_FORMAT = "framelo-look" as const;
export const FRAMELO_LOOK_SCHEMA_VERSION = 1 as const;
export const MAX_LOOK_IMPORT_BYTES = 10 * 1024 * 1024;
const MAX_LOOK_NAME_LENGTH = 120;
const MAX_JSON_DEPTH = 10;

const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const SAFE_DATA_IMAGE_PATTERN = /^data:image\/(jpeg|jpg|png|webp);base64,/i;
const UNSAFE_URI_SCHEME_PATTERN = /^(javascript|vbscript|data):/i;

interface ExportedLookPayload {
	format: typeof FRAMELO_LOOK_FORMAT;
	version: typeof FRAMELO_LOOK_SCHEMA_VERSION;
	exportedAt: string;
	name: string;
	snapshot: EditorPresetSnapshot;
}

export type LookImportFailureReason =
	| "file_too_large"
	| "invalid_json"
	| "unsafe_keys"
	| "invalid_schema"
	| "unsupported_version"
	| "invalid_name"
	| "out_of_range";

export type LookImportResult =
	| { ok: true; name: string; snapshot: EditorPresetSnapshot }
	| { ok: false; reason: LookImportFailureReason };

type NumericRangeRule = readonly [key: string, min: number, max: number];

const TOP_LEVEL_SNAPSHOT_RANGES: readonly NumericRangeRule[] = [
	["backgroundBlur", 0, 8],
	["borderRadius", 0, 50],
	["shadowIntensity", 0, 1],
	["zoomInDurationMs", 60, 4000],
	["zoomOutDurationMs", 60, 4000],
	["cameraSpringStiffnessMultiplier", 0.25, 3],
	["cameraSpringDampingMultiplier", 0.25, 3],
	["cameraSpringMassMultiplier", 0.25, 3],
	["zoomMotionBlur", 0, 2],
	["cursorSize", 0.5, 10],
	["cursorSmoothing", 0, 2],
	["cursorSpringStiffnessMultiplier", 0.25, 3],
	["cursorSpringDampingMultiplier", 0.25, 3],
	["cursorSpringMassMultiplier", 0.25, 3],
	["cursorMotionBlur", 0, 2],
	["cursorClickEffectScale", 0.5, 2],
	["cursorClickEffectOpacity", 0, 1],
	["cursorClickEffectDurationMs", 120, 1200],
	["cursorClickBounce", 0, 5],
	["cursorClickBounceDuration", 60, 500],
	["cursorSway", 0, 2],
];

const FRAME_SHADOW_RANGES: readonly NumericRangeRule[] = [
	["size", 0, FRAME_SHADOW_DETAIL_MAX],
	["opacity", 0, FRAME_SHADOW_DETAIL_MAX],
	["blur", 0, FRAME_SHADOW_DETAIL_MAX],
];

const FRAME_BORDER_RANGES: readonly NumericRangeRule[] = [
	["width", FRAME_BORDER_WIDTH_MIN, FRAME_BORDER_WIDTH_MAX],
	["opacity", 0, 1],
];

const WEBCAM_RANGES: readonly NumericRangeRule[] = [
	["positionX", 0, 1],
	["positionY", 0, 1],
	["size", 10, 100],
	["width", 10, 100],
	["height", 10, 100],
	["roundness", 0, 100],
	["shadow", 0, 1],
	["margin", 0, 96],
];

const AUTO_CAPTION_NUMERIC_RANGES: readonly NumericRangeRule[] = [
	["fontSize", 16, 72],
	["bottomOffset", 0, 30],
	["maxWidth", 40, 95],
	["maxRows", 1, 4],
	["boxRadius", 0, 40],
	["backgroundOpacity", 0, 1],
	["strokeWidth", 0, 6],
];

const CAPTION_ENUM_RULES: readonly (readonly [string, ReadonlySet<unknown>])[] = [
	["fontWeight", new Set<unknown>([400, 600, 700, 800])],
	["verticalPosition", new Set<unknown>(["bottom", "middle", "top"])],
	["animationStyle", new Set<unknown>(["none", "fade", "rise", "pop"])],
	["highlightMode", new Set<unknown>(["none", "color", "pill", "scale"])],
];
const HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const CAPTION_BOOLEAN_KEYS = ["enabled", "timelineQuickAdd", "textShadow", "uppercase"] as const;
const CAPTION_HEX_COLOR_KEYS = [
	"activeTextColor",
	"backgroundColor",
	"strokeColor",
	"highlightColor",
] as const;
const CAPTION_TEXT_KEYS = ["language", "fontFamily", "textColor", "inactiveTextColor"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function inspectJsonSafety(value: unknown, depth = 0): "safe" | "unsafe_keys" | "too_deep" {
	if (depth > MAX_JSON_DEPTH) return "too_deep";
	if (Array.isArray(value)) {
		for (const item of value) {
			const status = inspectJsonSafety(item, depth + 1);
			if (status !== "safe") return status;
		}
		return "safe";
	}
	if (!isPlainObject(value)) return "safe";
	for (const key of Object.keys(value)) {
		if (FORBIDDEN_OBJECT_KEYS.has(key)) return "unsafe_keys";
		const status = inspectJsonSafety(value[key], depth + 1);
		if (status !== "safe") return status;
	}
	return "safe";
}

function isInRange(value: unknown, min: number, max: number): boolean {
	return isFiniteNumber(value) && value >= min && value <= max;
}

function validateNumericRanges(
	record: Record<string, unknown>,
	rules: readonly NumericRangeRule[],
): boolean {
	for (const [key, min, max] of rules) {
		if (record[key] === undefined) continue;
		if (!isInRange(record[key], min, max)) return false;
	}
	return true;
}

function validateWallpaperField(wallpaper: unknown): boolean {
	if (wallpaper === undefined) return true;
	if (typeof wallpaper !== "string") return false;
	const trimmed = wallpaper.trim();
	if (!UNSAFE_URI_SCHEME_PATTERN.test(trimmed)) return true;
	return SAFE_DATA_IMAGE_PATTERN.test(trimmed);
}

function validatePaddingField(padding: unknown): boolean {
	if (padding === undefined) return true;
	if (typeof padding === "number") return isInRange(padding, 0, 100);
	if (!isPlainObject(padding)) return false;
	if (padding.linked !== undefined && typeof padding.linked !== "boolean") return false;
	const verticalMax = padding.linked === false ? ADVANCED_VERTICAL_PADDING_MAX : 100;
	return validateNumericRanges(padding, [
		["top", 0, verticalMax],
		["bottom", 0, verticalMax],
		["left", 0, 100],
		["right", 0, 100],
	]);
}

function validateCropRegionField(cropRegion: unknown): boolean {
	if (cropRegion === undefined) return true;
	if (!isPlainObject(cropRegion)) return false;
	const validRanges = validateNumericRanges(cropRegion, [
		["x", 0, 1],
		["y", 0, 1],
		["width", 0.01, 1],
		["height", 0.01, 1],
	]);
	if (!validRanges) return false;
	const x = typeof cropRegion.x === "number" ? cropRegion.x : 0;
	const y = typeof cropRegion.y === "number" ? cropRegion.y : 0;
	const width = typeof cropRegion.width === "number" ? cropRegion.width : 0;
	const height = typeof cropRegion.height === "number" ? cropRegion.height : 0;
	return x + width <= 1.0001 && y + height <= 1.0001;
}

function validateColorGradeField(colorGrade: unknown): boolean {
	if (colorGrade === undefined) return true;
	if (!isPlainObject(colorGrade)) return false;
	if (colorGrade.preset !== undefined && typeof colorGrade.preset !== "string") return false;
	for (const key of Object.keys(COLOR_GRADE_RANGES) as ColorGradeValueKey[]) {
		const raw = colorGrade[key];
		if (raw === undefined) continue;
		const { min, max } = COLOR_GRADE_RANGES[key];
		if (!isInRange(raw, min, max)) return false;
	}
	return true;
}

function validateOptionalObjectRanges(value: unknown, rules: readonly NumericRangeRule[]): boolean {
	if (value === undefined) return true;
	if (!isPlainObject(value)) return false;
	return validateNumericRanges(value, rules);
}

function validateOptionalFields(
	record: Record<string, unknown>,
	keys: readonly string[],
	predicate: (value: unknown) => boolean,
): boolean {
	return keys.every((key) => record[key] === undefined || predicate(record[key]));
}

function validateAutoCaptionSettingsField(value: unknown): boolean {
	if (value === undefined) return true;
	if (!isPlainObject(value)) return false;
	return (
		validateNumericRanges(value, AUTO_CAPTION_NUMERIC_RANGES) &&
		CAPTION_ENUM_RULES.every(
			([key, allowed]) => value[key] === undefined || allowed.has(value[key]),
		) &&
		validateOptionalFields(value, CAPTION_BOOLEAN_KEYS, (v) => typeof v === "boolean") &&
		validateOptionalFields(
			value,
			CAPTION_HEX_COLOR_KEYS,
			(v) => typeof v === "string" && HEX_COLOR_PATTERN.test(v.trim()),
		) &&
		validateOptionalFields(
			value,
			CAPTION_TEXT_KEYS,
			(v) => typeof v === "string" && v.trim().length > 0,
		)
	);
}

function validateImportedSnapshot(snapshot: Record<string, unknown>): boolean {
	return (
		validateWallpaperField(snapshot.wallpaper) &&
		validatePaddingField(snapshot.padding) &&
		validateNumericRanges(snapshot, TOP_LEVEL_SNAPSHOT_RANGES) &&
		validateCropRegionField(snapshot.cropRegion) &&
		validateOptionalObjectRanges(snapshot.frameShadow, FRAME_SHADOW_RANGES) &&
		validateOptionalObjectRanges(snapshot.frameBorder, FRAME_BORDER_RANGES) &&
		validateColorGradeField(snapshot.colorGrade) &&
		validateOptionalObjectRanges(snapshot.webcam, WEBCAM_RANGES) &&
		validateAutoCaptionSettingsField(snapshot.autoCaptionSettings)
	);
}

/** A versioned `.framelo-look.json` payload. */
export function serializeLookForExport(
	preset: Pick<EditorPreset, "name" | "snapshot">,
	exportedAt = new Date().toISOString(),
): string {
	const payload: ExportedLookPayload = {
		format: FRAMELO_LOOK_FORMAT,
		version: FRAMELO_LOOK_SCHEMA_VERSION,
		exportedAt,
		name: normalizePresetName(preset.name) ?? "Look",
		snapshot: normalizeEditorPresetSnapshot(preset.snapshot),
	};
	return `${JSON.stringify(payload, null, 2)}\n`;
}

/** Like `my-brand.framelo-look.json`. */
export function getLookExportFileName(name: string): string {
	const slug = name
		.trim()
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "-")
		.replaceAll(/^-+|-+$/g, "");
	return `${slug || "look"}.framelo-look.json`;
}

export function downloadLookJson(fileName: string, jsonContent: string): void {
	const blob = new Blob([jsonContent], { type: "application/json" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = fileName;
	link.rel = "noopener";
	document.body.append(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(url);
}

/** Returns a unique saved look name by appending ` (2)`, ` (3)`, ... when needed. */
export function deduplicateLookName(
	desiredName: string,
	existingPresets: readonly Pick<EditorPreset, "name">[],
): string {
	const existingLower = new Set(existingPresets.map((preset) => preset.name.toLocaleLowerCase()));
	if (!existingLower.has(desiredName.toLocaleLowerCase())) {
		return desiredName;
	}
	let suffix = 2;
	while (existingLower.has(`${desiredName} (${suffix})`.toLocaleLowerCase())) {
		suffix += 1;
	}
	return `${desiredName} (${suffix})`;
}

/**
 * Strictly validates and sanitizes an imported `.framelo-look.json` payload.
 * Rejects malformed JSON, prototype-pollution keys, invalid schema/versions, and out-of-range values.
 */
export function parseImportedLookJson(rawText: string): LookImportResult {
	if (rawText.length === 0 || rawText.length > MAX_LOOK_IMPORT_BYTES) {
		return { ok: false, reason: rawText.length === 0 ? "invalid_json" : "file_too_large" };
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch {
		return { ok: false, reason: "invalid_json" };
	}

	const safety = inspectJsonSafety(parsed);
	if (safety === "unsafe_keys") return { ok: false, reason: "unsafe_keys" };
	if (safety === "too_deep" || !isPlainObject(parsed)) {
		return { ok: false, reason: "invalid_schema" };
	}

	if (parsed.format !== FRAMELO_LOOK_FORMAT) {
		return { ok: false, reason: "invalid_schema" };
	}
	if (parsed.version !== FRAMELO_LOOK_SCHEMA_VERSION) {
		return { ok: false, reason: "unsupported_version" };
	}

	const normalizedName = normalizePresetName(parsed.name);
	if (!normalizedName || normalizedName.length > MAX_LOOK_NAME_LENGTH) {
		return { ok: false, reason: "invalid_name" };
	}

	if (!isPlainObject(parsed.snapshot)) {
		return { ok: false, reason: "invalid_schema" };
	}
	if (!validateImportedSnapshot(parsed.snapshot)) {
		return { ok: false, reason: "out_of_range" };
	}

	return {
		ok: true,
		name: normalizedName,
		snapshot: normalizeEditorPresetSnapshot({
			borderRadiusUnit: "percent",
			...parsed.snapshot,
		}),
	};
}
