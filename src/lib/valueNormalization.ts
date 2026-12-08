// Lenient readers for values loaded from project files, settings, sidecars and IPC payloads:
// callers fall back to a default (or reject the payload) when a value is missing or malformed.

export function isFiniteNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

/** A plain object (not null, not an array). */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** The named fields of `value` when every one is a finite number, else null. */
export function pickFiniteNumbers<K extends string>(
	value: unknown,
	keys: readonly K[],
): Record<K, number> | null {
	if (!isRecord(value)) return null;
	const picked = {} as Record<K, number>;
	for (const key of keys) {
		const field = value[key];
		if (!isFiniteNumber(field)) return null;
		picked[key] = field;
	}
	return picked;
}

export function clamp(value: number, min: number, max: number) {
	return Math.min(max, Math.max(min, value));
}

/** `value` when it is a finite number, else `fallback`. */
export function finiteOr(value: unknown, fallback: number): number {
	return isFiniteNumber(value) ? value : fallback;
}

/** `value` clamped to `[min, max]` when it is a finite number, else `fallback`. */
export function clampedOr(value: unknown, min: number, max: number, fallback: number): number {
	return isFiniteNumber(value) ? clamp(value, min, max) : fallback;
}

/** `value` when it is a boolean, else `fallback`. */
export function booleanOr(value: unknown, fallback: boolean): boolean {
	return typeof value === "boolean" ? value : fallback;
}

/** `#RRGGBB` in upper case (`#RGB` is expanded), or `fallback` for anything else. */
export function normalizeHexColor(value: unknown, fallback: string): string {
	if (typeof value !== "string") return fallback;
	const trimmed = value.trim();
	if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed.toUpperCase();
	if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
		const [red, green, blue] = trimmed.slice(1).split("");
		return `#${red}${red}${green}${green}${blue}${blue}`.toUpperCase();
	}
	return fallback;
}
