/**
 * CSS `linear-gradient()` / `radial-gradient()` wallpapers painted on a 2D canvas the way the
 * preview's CSS draws them (CSS Images 3 geometry), so an export matches what was approved.
 *
 * Supported: angles (deg, rad, grad, turn) and `to <side|corner>`; radial shape (circle,
 * ellipse), size keywords or explicit lengths, and `at <position>` (keywords, %, px); colour
 * stops with zero, one or two positions (%, px) and any colour the canvas accepts, functional
 * ones (`rgba(1, 2, 3, 0.5)`) included. Not supported: colour hints, `calc()`, repeating
 * gradients and the 3/4-value position syntax (parsing returns null).
 */

type CssLength = { value: number; unit: "%" | "px" };

export interface CssColorStop {
	color: string;
	position: CssLength | null;
}

/** `to <side|corner>` as signs: x -1 left, 1 right; y -1 top, 1 bottom; 0 for none. */
export type LinearGradientDirection =
	| { kind: "angle"; degrees: number }
	| { kind: "to"; x: -1 | 0 | 1; y: -1 | 0 | 1 };

type RadialGradientSize =
	| { kind: "closest-side" | "closest-corner" | "farthest-side" | "farthest-corner" }
	| { kind: "explicit"; x: CssLength; y: CssLength };

export type CssGradient =
	| { kind: "linear"; direction: LinearGradientDirection; stops: CssColorStop[] }
	| {
			kind: "radial";
			shape: "circle" | "ellipse";
			size: RadialGradientSize;
			position: { x: CssLength; y: CssLength };
			stops: CssColorStop[];
	  };

/** The gradient line of a linear gradient on a `width` x `height` box. */
export interface LinearGradientLine {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
	length: number;
}

const ANGLE_UNITS_TO_DEGREES: Record<string, number> = {
	deg: 1,
	grad: 0.9,
	rad: 180 / Math.PI,
	turn: 360,
};
const SIZE_KEYWORDS = new Set([
	"closest-side",
	"closest-corner",
	"farthest-side",
	"farthest-corner",
]);
const CENTER: CssLength = { value: 50, unit: "%" };

/** Splits on `separator` outside parentheses; parts are trimmed, empty ones dropped. */
function splitTopLevel(value: string, separator: RegExp): string[] {
	const parts: string[] = [];
	let depth = 0;
	let current = "";
	for (const char of value) {
		if (char === "(") depth++;
		else if (char === ")") depth = Math.max(0, depth - 1);
		if (depth === 0 && separator.test(char)) {
			if (current.trim()) parts.push(current.trim());
			current = "";
			continue;
		}
		current += char;
	}
	if (current.trim()) parts.push(current.trim());
	return parts;
}

function parseLength(token: string): CssLength | null {
	const match = /^(-?(?:\d+(?:\.\d*)?|\.\d+))(%|px)?$/i.exec(token);
	if (!match) return null;
	const value = Number(match[1]);
	if (!match[2]) return value === 0 ? { value: 0, unit: "px" } : null;
	return { value, unit: match[2].toLowerCase() as CssLength["unit"] };
}

function parseAngle(token: string): number | null {
	const match = /^(-?(?:\d+(?:\.\d*)?|\.\d+))(deg|grad|rad|turn)?$/i.exec(token);
	if (!match) return null;
	const value = Number(match[1]);
	if (!match[2]) return value === 0 ? 0 : null;
	return value * ANGLE_UNITS_TO_DEGREES[match[2].toLowerCase()];
}

function parseLinearDirection(part: string): LinearGradientDirection | null {
	const tokens = part.toLowerCase().split(/\s+/);
	if (tokens.length === 1) {
		const degrees = parseAngle(tokens[0]);
		return degrees === null ? null : { kind: "angle", degrees };
	}
	if (tokens[0] !== "to" || tokens.length > 3) return null;
	let x: -1 | 0 | 1 = 0;
	let y: -1 | 0 | 1 = 0;
	for (const token of tokens.slice(1)) {
		if (token === "left" && x === 0) x = -1;
		else if (token === "right" && x === 0) x = 1;
		else if (token === "top" && y === 0) y = -1;
		else if (token === "bottom" && y === 0) y = 1;
		else return null;
	}
	return { kind: "to", x, y };
}

const POSITION_KEYWORDS: Record<string, { axis: "x" | "y" | "either"; value: number }> = {
	left: { axis: "x", value: 0 },
	right: { axis: "x", value: 100 },
	top: { axis: "y", value: 0 },
	bottom: { axis: "y", value: 100 },
	center: { axis: "either", value: 50 },
};

function parsePosition(tokens: string[]): { x: CssLength; y: CssLength } | null {
	if (tokens.length === 0 || tokens.length > 2) return null;
	const parsed = tokens.map((token) => {
		const keyword = POSITION_KEYWORDS[token.toLowerCase()];
		if (keyword) {
			return { axis: keyword.axis, length: { value: keyword.value, unit: "%" } as CssLength };
		}
		const length = parseLength(token);
		return length ? { axis: "either" as const, length } : null;
	});
	if (parsed.includes(null)) return null;
	const [first, second] = parsed as Array<{ axis: "x" | "y" | "either"; length: CssLength }>;
	if (!second) {
		return first.axis === "y" ? { x: CENTER, y: first.length } : { x: first.length, y: CENTER };
	}
	// Keywords may come in either order ("top left"); lengths are x then y.
	const swap = first.axis === "y" || second.axis === "x";
	const [xEntry, yEntry] = swap ? [second, first] : [first, second];
	if (xEntry.axis === "y" || yEntry.axis === "x") return null;
	return { x: xEntry.length, y: yEntry.length };
}

type RadialPrelude = Omit<Extract<CssGradient, { kind: "radial" }>, "kind" | "stops">;
type RadialShapeAndSize = Pick<RadialPrelude, "shape" | "size">;

/** An explicit size: one px length is a circle, two lengths an ellipse; null otherwise. */
function parseExplicitRadialSize(
	lengths: CssLength[],
	shape: "circle" | "ellipse" | null,
): RadialShapeAndSize | null {
	if (lengths.length === 1 && shape !== "ellipse" && lengths[0].unit === "px") {
		return { shape: "circle", size: { kind: "explicit", x: lengths[0], y: lengths[0] } };
	}
	if (lengths.length === 2 && shape !== "circle") {
		return { shape: "ellipse", size: { kind: "explicit", x: lengths[0], y: lengths[1] } };
	}
	return null;
}

/** The `<shape> <size>` tokens before `at`, in either order. */
function parseRadialShapeAndSize(tokens: string[]): RadialShapeAndSize | null {
	let shape: "circle" | "ellipse" | null = null;
	let size: RadialGradientSize | null = null;
	const lengths: CssLength[] = [];
	for (const token of tokens) {
		const lower = token.toLowerCase();
		if ((lower === "circle" || lower === "ellipse") && !shape) {
			shape = lower;
		} else if (SIZE_KEYWORDS.has(lower) && !size && lengths.length === 0) {
			size = { kind: lower as "closest-side" };
		} else {
			const length = parseLength(token);
			if (!length || size) return null;
			lengths.push(length);
		}
	}
	if (lengths.length > 0) return parseExplicitRadialSize(lengths, shape);
	return { shape: shape ?? "ellipse", size: size ?? { kind: "farthest-corner" } };
}

function parseRadialPrelude(part: string): RadialPrelude | null {
	const tokens = part.split(/\s+/);
	const atIndex = tokens.findIndex((token) => token.toLowerCase() === "at");
	const shapeTokens = atIndex === -1 ? tokens : tokens.slice(0, atIndex);
	let position = { x: CENTER, y: CENTER };
	if (atIndex !== -1) {
		const parsed = parsePosition(tokens.slice(atIndex + 1));
		if (!parsed) return null;
		position = parsed;
	}
	const shapeAndSize = parseRadialShapeAndSize(shapeTokens);
	if (!shapeAndSize) return null;
	return { shape: shapeAndSize.shape, size: shapeAndSize.size, position };
}

/** One comma-separated stop: a colour and up to two positions, in either order. */
function parseColorStops(part: string): CssColorStop[] | null {
	const tokens = splitTopLevel(part, /\s/);
	let color: string | null = null;
	const positions: CssLength[] = [];
	for (const token of tokens) {
		const length = parseLength(token);
		if (length) {
			positions.push(length);
		} else if (color === null) {
			color = token;
		} else {
			return null;
		}
	}
	// No colour is a colour hint (unsupported); more than two positions is invalid.
	if (color === null || positions.length > 2) return null;
	if (positions.length === 0) return [{ color, position: null }];
	return positions.map((position) => ({ color, position }));
}

function isRadialPrelude(part: string): boolean {
	const first = part.split(/\s+/)[0].toLowerCase();
	return (
		first === "circle" ||
		first === "ellipse" ||
		first === "at" ||
		SIZE_KEYWORDS.has(first) ||
		parseLength(first) !== null
	);
}

/** Parses a `linear-gradient(...)` or `radial-gradient(...)` value; null when unsupported. */
export function parseCssGradient(value: string): CssGradient | null {
	const match = /^\s*(linear|radial)-gradient\(([\s\S]*)\)\s*$/i.exec(value);
	if (!match) return null;
	const kind = match[1].toLowerCase() as "linear" | "radial";
	const args = splitTopLevel(match[2], /,/);
	if (args.length === 0) return null;

	let stopArgs = args;
	let direction: LinearGradientDirection = { kind: "angle", degrees: 180 };
	let radial: ReturnType<typeof parseRadialPrelude> = {
		shape: "ellipse",
		size: { kind: "farthest-corner" },
		position: { x: CENTER, y: CENTER },
	};
	if (kind === "linear") {
		const parsed = parseLinearDirection(args[0]);
		if (parsed) {
			direction = parsed;
			stopArgs = args.slice(1);
		} else if (/^(to\s|-?[\d.]+(deg|grad|rad|turn)$)/i.test(args[0])) {
			return null;
		}
	} else if (isRadialPrelude(args[0])) {
		radial = parseRadialPrelude(args[0]);
		if (!radial) return null;
		stopArgs = args.slice(1);
	}

	const stops: CssColorStop[] = [];
	for (const arg of stopArgs) {
		const parsed = parseColorStops(arg);
		if (!parsed) return null;
		stops.push(...parsed);
	}
	if (stops.length < 2) return null;
	return kind === "linear" ? { kind, direction, stops } : { kind, ...radial, stops };
}

/** A linear direction as a CSS angle in degrees (0 = to top, clockwise) for a box. */
export function getLinearGradientAngle(
	direction: LinearGradientDirection,
	width: number,
	height: number,
): number {
	if (direction.kind === "angle") return direction.degrees;
	const { x, y } = direction;
	if (x === 0) return y < 0 ? 0 : 180;
	if (y === 0) return x > 0 ? 90 : 270;
	// A corner: the gradient line is perpendicular to the diagonal joining the two
	// neighbouring corners, so it points along (x·height, y·width).
	return (Math.atan2(x * height, -y * width) * 180) / Math.PI;
}

/**
 * The CSS gradient line for `angleDegrees` on a `width` x `height` box: through the centre,
 * long enough that its perpendiculars through the ends touch the farthest corners
 * (|w·sin a| + |h·cos a|).
 */
export function getLinearGradientLine(
	angleDegrees: number,
	width: number,
	height: number,
): LinearGradientLine {
	const radians = (angleDegrees * Math.PI) / 180;
	const dx = Math.sin(radians);
	const dy = -Math.cos(radians);
	const length = Math.abs(width * dx) + Math.abs(height * dy);
	const cx = width / 2;
	const cy = height / 2;
	return {
		x0: cx - (dx * length) / 2,
		y0: cy - (dy * length) / 2,
		x1: cx + (dx * length) / 2,
		y1: cy + (dy * length) / 2,
		length,
	};
}

function resolveLength(length: CssLength, basis: number): number {
	return length.unit === "%" ? (length.value / 100) * basis : length.value;
}

/**
 * Stop offsets along a gradient line `lineLength` px long, as fractions with the CSS fix-ups:
 * a missing first/last position is 0%/100%, a position below an earlier one is raised to it,
 * and runs of missing positions are spread evenly between their neighbours.
 */
export function resolveColorStopOffsets(stops: CssColorStop[], lineLength: number): number[] {
	const offsets: Array<number | null> = stops.map((stop) =>
		stop.position ? resolveLength(stop.position, lineLength) / (lineLength || 1) : null,
	);
	if (offsets.length === 0) return [];
	offsets[0] ??= 0;
	offsets[offsets.length - 1] ??= 1;
	let max = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < offsets.length; i++) {
		const offset = offsets[i];
		if (offset === null) continue;
		max = Math.max(max, offset);
		offsets[i] = max;
	}
	let i = 1;
	while (i < offsets.length) {
		if (offsets[i] !== null) {
			i++;
			continue;
		}
		let next = i;
		while (offsets[next] === null) next++;
		const start = offsets[i - 1] as number;
		const end = offsets[next] as number;
		for (let j = i; j < next; j++) {
			offsets[j] = start + ((end - start) * (j - i + 1)) / (next - i + 1);
		}
		// offsets[next] is set; the scan resumes after it.
		i = next + 1;
	}
	return offsets as number[];
}

/**
 * Canvas stops accept offsets in [0, 1] only. Offsets outside it extend the gradient: returns
 * the range to stretch the line (or radius) over, and the offsets remapped into it. A radius
 * cannot start below 0 (`extendStart` false): earlier offsets clamp to the centre.
 */
function fitOffsets(
	offsets: number[],
	extendStart: boolean,
): { start: number; end: number; offsets: number[] } {
	const start = extendStart ? Math.min(0, offsets[0]) : 0;
	const end = Math.max(1, offsets.at(-1) ?? 1);
	const span = end - start || 1;
	return { start, end, offsets: offsets.map((offset) => (offset - start) / span) };
}

/** The ellipse (or circle) radii of a radial gradient centred at (cx, cy) on a box. */
export function getRadialGradientRadii(
	gradient: Extract<CssGradient, { kind: "radial" }>,
	cx: number,
	cy: number,
	width: number,
	height: number,
): { rx: number; ry: number } {
	const { size, shape } = gradient;
	if (size.kind === "explicit") {
		return { rx: resolveLength(size.x, width), ry: resolveLength(size.y, height) };
	}
	const sidesX = [Math.abs(cx), Math.abs(width - cx)];
	const sidesY = [Math.abs(cy), Math.abs(height - cy)];
	const closest = size.kind.startsWith("closest");
	const pick = closest ? Math.min : Math.max;
	const sideX = pick(...sidesX);
	const sideY = pick(...sidesY);
	if (shape === "circle") {
		if (size.kind.endsWith("side")) {
			const radius = pick(sideX, sideY);
			return { rx: radius, ry: radius };
		}
		const radius = Math.hypot(sideX, sideY);
		return { rx: radius, ry: radius };
	}
	if (size.kind.endsWith("side")) return { rx: sideX, ry: sideY };
	// A corner ellipse keeps the side ellipse's aspect ratio and passes through the corner.
	return { rx: sideX * Math.SQRT2, ry: sideY * Math.SQRT2 };
}

function addColorStops(target: CanvasGradient, stops: CssColorStop[], offsets: number[]): void {
	for (let i = 0; i < stops.length; i++) {
		target.addColorStop(Math.min(1, Math.max(0, offsets[i])), stops[i].color);
	}
}

/**
 * Paints `gradient` over a `width` x `height` canvas as CSS would draw it on a box that size.
 * Throws when the canvas rejects a colour.
 */
export function paintCssGradient(
	ctx: CanvasRenderingContext2D,
	gradient: CssGradient,
	width: number,
	height: number,
): void {
	if (gradient.kind === "linear") {
		const angle = getLinearGradientAngle(gradient.direction, width, height);
		const line = getLinearGradientLine(angle, width, height);
		const fitted = fitOffsets(resolveColorStopOffsets(gradient.stops, line.length), true);
		const dx = line.x1 - line.x0;
		const dy = line.y1 - line.y0;
		const canvasGradient = ctx.createLinearGradient(
			line.x0 + dx * fitted.start,
			line.y0 + dy * fitted.start,
			line.x0 + dx * fitted.end,
			line.y0 + dy * fitted.end,
		);
		addColorStops(canvasGradient, gradient.stops, fitted.offsets);
		ctx.fillStyle = canvasGradient;
		ctx.fillRect(0, 0, width, height);
		return;
	}

	const cx = resolveLength(gradient.position.x, width);
	const cy = resolveLength(gradient.position.y, height);
	const { rx, ry } = getRadialGradientRadii(gradient, cx, cy, width, height);
	if (!(rx > 0 && ry > 0)) {
		// A degenerate ellipse shows the last stop's colour (as CSS does).
		const lastStop = gradient.stops.at(-1);
		if (lastStop) {
			ctx.fillStyle = lastStop.color;
			ctx.fillRect(0, 0, width, height);
		}
		return;
	}
	// Offsets measure along the horizontal radius; the ellipse squashes the circle vertically.
	const fitted = fitOffsets(resolveColorStopOffsets(gradient.stops, rx), false);
	const scaleY = ry / rx;
	const canvasGradient = ctx.createRadialGradient(cx, 0, 0, cx, 0, rx * fitted.end);
	addColorStops(canvasGradient, gradient.stops, fitted.offsets);
	ctx.save();
	ctx.translate(0, cy);
	ctx.scale(1, scaleY);
	ctx.fillStyle = canvasGradient;
	ctx.fillRect(0, -cy / scaleY, width, height / scaleY);
	ctx.restore();
}
