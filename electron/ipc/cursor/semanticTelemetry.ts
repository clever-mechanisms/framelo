import {
	clamp,
	isFiniteNumber,
	isRecord,
	pickFiniteNumbers,
} from "../../../src/lib/valueNormalization";
import type { CursorTelemetryPoint, CursorVisualType, WindowBounds } from "../../ipcCore/types";

export interface SemanticTarget {
	role: string;
	subrole?: string;
	bounds?: WindowBounds;
	containerRole?: string;
	containerBounds?: WindowBounds;
	caretBounds?: WindowBounds;
	isNoise?: boolean;
	pid?: number;
}

export type CapturePoint = CursorTelemetryPoint & {
	inBounds?: boolean;
	semanticTarget?: SemanticTarget;
};
export type ScrollEvent = { timeMs: number; deltaX: number; deltaY: number; velocity?: number };
export type AppSwitch = {
	timeMs: number;
	appName: string;
	bundleId?: string;
	windowTitle?: string;
};
export type CaptureEvents = { scrollEvents: ScrollEvent[]; appSwitches: AppSwitch[] };

export function fields(value: unknown): Record<string, unknown> {
	return isRecord(value) ? value : {};
}

const visualTypes: ReadonlySet<unknown> = new Set<CursorVisualType>([
	"arrow",
	"text",
	"pointer",
	"crosshair",
	"open-hand",
	"closed-hand",
	"resize-ew",
	"resize-ns",
	"not-allowed",
]);

export function isCursorVisualType(value: unknown): value is CursorVisualType {
	return visualTypes.has(value);
}

function label(value: unknown) {
	return typeof value === "string" && value.trim() ? value : undefined;
}

const unitFrame: WindowBounds = { x: 0, y: 0, width: 1, height: 1 };

export function normalizedRect(
	raw: unknown,
	frame = unitFrame,
	caret = false,
): WindowBounds | undefined {
	const rect = pickFiniteNumbers(raw, ["x", "y", "width", "height"]);
	if (!rect) return;
	const { x, y, width, height } = rect;
	if (width < 0 || height <= 0 || (!caret && width === 0)) return;
	const left = clamp((x - frame.x) / frame.width, 0, 1);
	const top = clamp((y - frame.y) / frame.height, 0, 1);
	const right = clamp((x + width - frame.x) / frame.width, 0, 1);
	const bottom = clamp((y + height - frame.y) / frame.height, 0, 1);
	const visibleCaret = caret && width === 0 && x >= frame.x && x <= frame.x + frame.width;
	if (top >= bottom || (left >= right && !visibleCaret)) return;
	return { x: left, y: top, width: right - left, height: bottom - top };
}

export function normalizeSemanticTarget(
	raw: unknown,
	frame = unitFrame,
): SemanticTarget | undefined {
	const obj = fields(raw);
	const role = label(obj.role);
	if (!role) return;
	const target: SemanticTarget = { role };
	const subrole = label(obj.subrole);
	if (subrole) target.subrole = subrole;
	const bounds = normalizedRect(obj.bounds, frame);
	if (bounds) target.bounds = bounds;
	const caret = normalizedRect(obj.caretBounds, frame, true);
	if (caret) target.caretBounds = caret;
	const container = normalizedRect(obj.containerBounds, frame);
	const containerRole = label(obj.containerRole);
	if (container && containerRole) {
		const area = container.width * container.height;
		if (
			containerRole !== "AXGroup" ||
			(area >= 0.1 - Number.EPSILON && area <= 0.65 + Number.EPSILON)
		) {
			target.containerRole = containerRole;
			target.containerBounds = container;
		}
	}
	if (typeof obj.isNoise === "boolean") target.isNoise = obj.isNoise;
	if (isFiniteNumber(obj.pid) && Number.isInteger(obj.pid) && obj.pid > 0) target.pid = obj.pid;
	return target;
}

function readScroll(raw: unknown): ScrollEvent | undefined {
	const { timeMs, deltaX, deltaY, velocity } = fields(raw);
	if (!isFiniteNumber(timeMs) || timeMs < 0 || !isFiniteNumber(deltaX) || !isFiniteNumber(deltaY))
		return;
	if (deltaX === 0 && deltaY === 0) return;
	return {
		timeMs,
		deltaX,
		deltaY,
		...(isFiniteNumber(velocity) && velocity >= 0 && { velocity }),
	};
}

function readAppSwitch(raw: unknown): AppSwitch | undefined {
	const obj = fields(raw);
	const appName = label(obj.appName);
	if (!isFiniteNumber(obj.timeMs) || obj.timeMs < 0 || !appName) return;
	const bundleId = label(obj.bundleId);
	const windowTitle = label(obj.windowTitle);
	return {
		timeMs: obj.timeMs,
		appName,
		...(bundleId && { bundleId }),
		...(windowTitle && { windowTitle }),
	};
}

function eventList<T extends { timeMs: number }>(
	list: unknown,
	read: (raw: unknown) => T | undefined,
): T[] {
	return Array.isArray(list)
		? list
				.map(read)
				.filter((entry): entry is T => entry !== undefined)
				.sort((a, b) => a.timeMs - b.timeMs)
		: [];
}

export function optionalCaptureEvents(raw: unknown): Partial<CaptureEvents> {
	const obj = fields(raw);
	const scrollEvents = eventList(obj.scrollEvents, readScroll);
	const appSwitches = eventList(obj.appSwitches, readAppSwitch);
	return {
		...(scrollEvents.length > 0 && { scrollEvents }),
		...(appSwitches.length > 0 && { appSwitches }),
	};
}

export function numericFields(line: string, count: number): number[] | null {
	const parts = line.split(":");
	if (parts.length !== count || parts.some((part) => !part.trim())) return null;
	const numbers = parts.map(Number);
	return numbers.every(Number.isFinite) ? numbers : null;
}

type NativeActivity =
	| { kind: "scroll"; event: ScrollEvent }
	| { kind: "app"; event: AppSwitch }
	| {
			kind: "semantic";
			trigger: "mousedown" | "typing";
			timeMs: number;
			raw: Record<string, unknown>;
	  };

export function parseActivityLine(
	line: string,
	captureTime: (mono: number) => number | null,
): NativeActivity | undefined {
	if (line.startsWith("SCROLL:")) {
		const values = numericFields(line.slice(7), 4);
		if (!values) return;
		const [deltaX, deltaY, velocity, mono] = values;
		const event = readScroll({ deltaX, deltaY, velocity, timeMs: captureTime(mono) });
		if (event) return { kind: "scroll", event };
		return;
	}
	if (!line.startsWith("APP_SWITCH:") && !line.startsWith("SEMANTIC:")) return;
	let obj: Record<string, unknown>;
	try {
		obj = fields(JSON.parse(line.slice(line.indexOf(":") + 1)));
	} catch {
		return;
	}
	if (!isFiniteNumber(obj.monotonicMs)) return;
	const timeMs = captureTime(obj.monotonicMs);
	if (timeMs === null) return;
	if (line.startsWith("APP_SWITCH:")) {
		const event = readAppSwitch({ ...obj, timeMs });
		if (event) return { kind: "app", event };
	} else if (obj.trigger === "mousedown" || obj.trigger === "typing") {
		return { kind: "semantic", trigger: obj.trigger, timeMs, raw: obj };
	}
}
