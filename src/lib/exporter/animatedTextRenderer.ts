import type { AnnotationRegion } from "@/lib/scene/model/annotations";
import {
	characterAlphas,
	sampleTextAnimationFrame,
	type TextAnimationFrame,
	textFrameKey,
} from "@/lib/scene/textFx/textAnimation";
import {
	type AnnotationTextFx,
	resolveTextFontWeight,
	resolveTextFx,
} from "@/lib/scene/textFx/textFx";

/**
 * Canvas renderer for text annotations that carry `textFx` (animations, title
 * presets). The editor preview and the exporter both draw through
 * `renderAnimatedText`, so a scrubbed preview frame and an
 * exported frame are the same pixels. Text without `textFx` keeps the original
 * renderer.
 */

export interface AnimatedTextBox {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** Framelo's original text box padding, at the 1920-wide reference. */
const CONTAINER_PADDING = 8;

// Ported from Cap (github.com/CapSoftware/Cap, AGPL-3.0): crates/rendering/src/layers/text.rs
/** Radius (em) and alpha of each halo ring, outermost faintest. */
const GLOW_RINGS: ReadonlyArray<readonly [number, number]> = [
	[0.04, 0.16],
	[0.09, 0.1],
	[0.16, 0.06],
];
/** Hard drop shadow: offset in em and strength multiplier. */
const SHADOW_OFFSET_EM: readonly [number, number] = [0.02, 0.055];
const SHADOW_ALPHA = 0.85;

/** Eight compass directions at `radius`, the diagonals pulled in so every copy sits on one circle. */
function ring(radius: number): Array<[number, number]> {
	const diagonal = radius * Math.SQRT1_2;
	return [
		[radius, 0],
		[-radius, 0],
		[0, radius],
		[0, -radius],
		[diagonal, diagonal],
		[-diagonal, diagonal],
		[diagonal, -diagonal],
		[-diagonal, -diagonal],
	];
}

/**
 * How far animated text may draw outside its box: slide/bounce travel, zoom,
 * glow, shadow and stroke. Everything beyond is clipped, identically in the
 * preview canvas and the export.
 */
export function getAnimatedTextOverscan(
	annotation: Pick<AnnotationRegion, "style" | "textFx">,
	width: number,
	height: number,
	scaleFactor: number,
): number {
	const fx = resolveTextFx(annotation);
	const fontPx = annotation.style.fontSize * scaleFactor;
	return Math.ceil(
		fontPx * 1.25 + fx.strokeWidth * scaleFactor + Math.max(width, height, 0) * 0.2,
	);
}

/** The animation state at `timeMs`, or null when the text draws nothing. */
function sampleAnimatedText(
	annotation: Pick<AnnotationRegion, "style" | "textFx" | "startMs" | "endMs">,
	timeMs: number,
	scaleFactor: number,
): TextAnimationFrame | null {
	return sampleTextAnimationFrame(
		resolveTextFx(annotation),
		timeMs,
		annotation.startMs,
		annotation.endMs,
		annotation.style.fontSize * scaleFactor,
	);
}

/** Changes whenever `renderAnimatedText` would draw something different for the same inputs. */
export function animatedTextFrameKey(
	annotation: Pick<AnnotationRegion, "style" | "textFx" | "startMs" | "endMs">,
	timeMs: number,
	scaleFactor: number,
): string {
	return textFrameKey(sampleAnimatedText(annotation, timeMs, scaleFactor));
}

export interface TextLine {
	text: string;
	/** Index of the line's first code point in the whole (cased) content. */
	start: number;
}

/**
 * Word-wrap like Framelo's original text renderer (break before the word that
 * overflows, drop the whitespace at the break), keeping each line's position
 * in the content so per-character effects can address it.
 */
export function layoutTextLines(
	content: string,
	measure: (text: string) => number,
	maxWidth: number,
): TextLine[] {
	const lines: TextLine[] = [];
	let offset = 0;
	for (const rawLine of content.split("\n")) {
		const rawLength = Array.from(rawLine).length;
		if (!rawLine) {
			lines.push({ text: "", start: offset });
			offset += 1;
			continue;
		}
		let current = "";
		let currentStart = offset;
		let pieceStart = offset;
		for (const piece of rawLine.split(/(\s+)/)) {
			if (!piece) continue;
			const pieceLength = Array.from(piece).length;
			const test = current + piece;
			if (current && measure(test) > maxWidth) {
				lines.push({ text: current, start: currentStart });
				const trimmed = piece.trimStart();
				currentStart = pieceStart + pieceLength - Array.from(trimmed).length;
				current = trimmed;
			} else {
				current = test;
			}
			pieceStart += pieceLength;
		}
		if (current) lines.push({ text: current, start: currentStart });
		offset += rawLength + 1;
	}
	return lines;
}

interface TextRun {
	text: string;
	x: number;
	alpha: number;
}

/** Split a line into runs of equal character alpha, positioned by measured prefix width. */
function lineRuns(
	line: TextLine,
	left: number,
	alphas: number[] | null,
	measure: (text: string) => number,
): TextRun[] {
	if (!alphas) return line.text ? [{ text: line.text, x: left, alpha: 1 }] : [];
	const chars = Array.from(line.text);
	const runs: TextRun[] = [];
	let runStart = 0;
	for (let index = 1; index <= chars.length; index++) {
		const alpha = alphas[line.start + runStart] ?? 1;
		if (index < chars.length && (alphas[line.start + index] ?? 1) === alpha) continue;
		if (alpha > 0) {
			const prefix = chars.slice(0, runStart).join("");
			runs.push({
				text: chars.slice(runStart, index).join(""),
				x: left + (prefix ? measure(prefix) : 0),
				alpha,
			});
		}
		runStart = index;
	}
	return runs;
}

function setLetterSpacing(ctx: CanvasRenderingContext2D, px: number) {
	(ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${px}px`;
}

/** Where lines anchor horizontally for the alignment. */
function alignedAnchorX(
	textAlign: AnnotationRegion["style"]["textAlign"],
	box: AnimatedTextBox,
	padding: number,
): number {
	if (textAlign === "center") return box.x + box.width / 2;
	if (textAlign === "right") return box.x + box.width - padding;
	return box.x + padding;
}

/** A line's left edge for the alignment, from the anchor and the line width. */
function alignedLineLeft(
	textAlign: AnnotationRegion["style"]["textAlign"],
	anchorX: number,
	width: number,
): number {
	if (textAlign === "center") return anchorX - width / 2;
	if (textAlign === "right") return anchorX - width;
	return anchorX;
}

/** Clips to the revealed part of a left-to-right wipe across the ink. */
function clipToWipe(
	ctx: CanvasRenderingContext2D,
	wipeLeft: number,
	wipeRight: number,
	margin: number,
	box: AnimatedTextBox,
	wipe: number,
): void {
	ctx.beginPath();
	ctx.rect(
		wipeLeft - margin,
		box.y - margin * 2,
		margin + (wipeRight - wipeLeft) * wipe,
		box.height + margin * 4,
	);
	ctx.clip();
}

interface PlacedLine {
	line: TextLine;
	left: number;
	width: number;
	y: number;
}

/** The laid-out text one `renderAnimatedText` call paints. */
interface TextPaintState {
	placed: PlacedLine[];
	runsByLine: TextRun[][];
	baseAlpha: number;
	fontPx: number;
	lineHeight: number;
	scaleFactor: number;
	firstY: number;
	inkLeft: number;
	inkRight: number;
	blockPadding: number;
	blockPaddingX: number;
}

/**
 * Reused by every `renderAnimatedText` call (it draws synchronously and never re-enters), so
 * painting a frame allocates no state object.
 */
const textPaint: TextPaintState = {
	placed: [],
	runsByLine: [],
	baseAlpha: 1,
	fontPx: 0,
	lineHeight: 0,
	scaleFactor: 1,
	firstY: 0,
	inkLeft: 0,
	inkRight: 0,
	blockPadding: 0,
	blockPaddingX: 0,
};

type RunPainter = (
	ctx: CanvasRenderingContext2D,
	run: TextRun,
	y: number,
	paint: TextPaintState,
) => void;

const fillRun: RunPainter = (ctx, run, y) => ctx.fillText(run.text, run.x, y);
const strokeRun: RunPainter = (ctx, run, y) => ctx.strokeText(run.text, run.x, y);
const underlineRun: RunPainter = (ctx, run, y, paint) => {
	const underlineY = y + paint.fontPx * 0.15;
	ctx.beginPath();
	ctx.moveTo(run.x, underlineY);
	ctx.lineTo(run.x + ctx.measureText(run.text).width, underlineY);
	ctx.stroke();
};

/** Draws every visible run, offset by (dx, dy), at its alpha times `alphaScale`. */
function drawRuns(
	ctx: CanvasRenderingContext2D,
	paint: TextPaintState,
	draw: RunPainter,
	alphaScale: number,
	dx = 0,
	dy = 0,
): void {
	const { placed, runsByLine, baseAlpha } = paint;
	for (let index = 0; index < placed.length; index++) {
		const entry = placed[index];
		for (const run of runsByLine[index]) {
			ctx.globalAlpha = baseAlpha * run.alpha * alphaScale;
			draw(ctx, { ...run, x: run.x + dx }, entry.y + dy, paint);
		}
	}
}

/** The text background: per line (growing with a typewriter reveal) or one block. */
function paintTextBackground(
	ctx: CanvasRenderingContext2D,
	style: AnnotationRegion["style"],
	fx: AnnotationTextFx,
	paint: TextPaintState,
): void {
	const { placed, runsByLine, fontPx, lineHeight, blockPadding, blockPaddingX } = paint;
	ctx.fillStyle = style.backgroundColor;
	if (fx.backgroundShape === "line") {
		// Framelo's original per-line background, growing with a typewriter reveal.
		for (let index = 0; index < placed.length; index++) {
			const entry = placed[index];
			const runs = runsByLine[index];
			if (runs.length === 0) continue;
			const revealedRight = Math.max(
				...runs.map((run) => run.x + ctx.measureText(run.text).width),
			);
			const horizontalPadding = fontPx * 0.2;
			const bgHeight = lineHeight + fontPx * 0.1 * 2;
			ctx.globalAlpha = paint.baseAlpha;
			ctx.beginPath();
			ctx.roundRect(
				entry.left - horizontalPadding,
				entry.y - bgHeight / 2,
				revealedRight - entry.left + horizontalPadding * 2,
				bgHeight,
				4 * paint.scaleFactor,
			);
			ctx.fill();
		}
		return;
	}

	const top = paint.firstY - lineHeight / 2 - blockPadding;
	const bottom = paint.firstY + (placed.length - 1) * lineHeight + lineHeight / 2 + blockPadding;
	const width = paint.inkRight - paint.inkLeft + blockPaddingX * 2;
	const height = bottom - top;
	const radius = fx.backgroundShape === "pill" ? height / 2 : Math.min(fontPx * 0.15, height / 2);
	ctx.globalAlpha = paint.baseAlpha;
	ctx.beginPath();
	ctx.roundRect(paint.inkLeft - blockPaddingX, top, width, height, Math.min(radius, width / 2));
	ctx.fill();
}

/** Shadow, glow, stroke, fill and underline passes over the runs. */
function paintTextLayers(
	ctx: CanvasRenderingContext2D,
	style: AnnotationRegion["style"],
	fx: AnnotationTextFx,
	paint: TextPaintState,
): void {
	const { fontPx } = paint;
	if (fx.shadow > 0) {
		ctx.fillStyle = "#000000";
		drawRuns(
			ctx,
			paint,
			fillRun,
			fx.shadow * SHADOW_ALPHA,
			fontPx * SHADOW_OFFSET_EM[0],
			fontPx * SHADOW_OFFSET_EM[1],
		);
	}
	if (fx.glow > 0) {
		ctx.fillStyle = style.color;
		for (const [radiusEm, ringAlpha] of GLOW_RINGS) {
			for (const [dx, dy] of ring(radiusEm * fontPx)) {
				drawRuns(ctx, paint, fillRun, ringAlpha * fx.glow, dx, dy);
			}
		}
	}
	const strokePx = fx.strokeWidth * paint.scaleFactor;
	if (strokePx > 0) {
		ctx.strokeStyle = fx.strokeColor;
		ctx.lineWidth = strokePx * 2;
		ctx.lineJoin = "round";
		drawRuns(ctx, paint, strokeRun, 1);
	}
	if (fx.gradientColor) {
		const gradient = ctx.createLinearGradient(paint.inkLeft, 0, paint.inkRight, 0);
		gradient.addColorStop(0, style.color);
		gradient.addColorStop(1, fx.gradientColor);
		ctx.fillStyle = gradient;
	} else {
		ctx.fillStyle = style.color;
	}
	drawRuns(ctx, paint, fillRun, 1);

	if (style.textDecoration === "underline") {
		ctx.strokeStyle = style.color;
		ctx.lineWidth = Math.max(1, fontPx / 16);
		drawRuns(ctx, paint, underlineRun, 1);
	}
}

/** Draw a text annotation with its fx at `timeMs` into `box` (canvas pixels). */
export function renderAnimatedText(
	ctx: CanvasRenderingContext2D,
	annotation: Pick<AnnotationRegion, "content" | "style" | "textFx" | "startMs" | "endMs">,
	box: AnimatedTextBox,
	scaleFactor: number,
	timeMs: number,
): void {
	const frame = sampleAnimatedText(annotation, timeMs, scaleFactor);
	if (!frame || box.width <= 0 || box.height <= 0) return;

	const style = annotation.style;
	const fx: AnnotationTextFx = resolveTextFx(annotation);
	const fontPx = style.fontSize * scaleFactor;
	const content = fx.uppercase ? annotation.content.toUpperCase() : annotation.content;
	const chars = Array.from(content);
	const alphas = characterAlphas(chars, frame);
	const margin = getAnimatedTextOverscan(annotation, box.width, box.height, scaleFactor);

	ctx.save();
	ctx.beginPath();
	ctx.rect(box.x - margin, box.y - margin, box.width + margin * 2, box.height + margin * 2);
	ctx.clip();

	const fontStyle = style.fontStyle === "italic" ? "italic" : "normal";
	ctx.font = `${fontStyle} ${resolveTextFontWeight(style, fx)} ${fontPx}px ${style.fontFamily}`;
	ctx.textBaseline = "middle";
	ctx.textAlign = "left";
	const measure = (text: string) => ctx.measureText(text).width;

	// Wrap at the resting letter spacing so a tracking reveal never reflows.
	const restSpacing = fx.letterSpacing * scaleFactor;
	setLetterSpacing(ctx, restSpacing);
	const padding = CONTAINER_PADDING * scaleFactor;
	const lines = layoutTextLines(content, measure, box.width - padding * 2);
	setLetterSpacing(ctx, restSpacing + frame.trackingEm * fontPx);

	const lineHeight = fontPx * fx.lineHeight;
	const centerY = box.y + box.height / 2;
	const firstY = centerY - ((lines.length - 1) * lineHeight) / 2;
	const anchorX = alignedAnchorX(style.textAlign, box, padding);
	const placed: PlacedLine[] = lines.map((line, index) => {
		const width = line.text ? measure(line.text) : 0;
		const left = alignedLineLeft(style.textAlign, anchorX, width);
		return { line, left, width, y: firstY + index * lineHeight };
	});
	const inked = placed.filter((entry) => entry.width > 0);
	if (inked.length === 0) {
		ctx.restore();
		return;
	}
	const inkLeft = Math.min(...inked.map((entry) => entry.left));
	const inkRight = Math.max(...inked.map((entry) => entry.left + entry.width));

	// Animation transform about the box centre, like Cap.
	const centerX = box.x + box.width / 2;
	ctx.translate(centerX + frame.offsetX, centerY + frame.offsetY);
	ctx.scale(frame.scale, frame.scale);
	ctx.translate(-centerX, -centerY);

	const hasBackground = Boolean(style.backgroundColor && style.backgroundColor !== "transparent");
	const blockPadding = fontPx * 0.2;
	const blockPaddingX = fx.backgroundShape === "pill" ? fontPx * 0.5 : blockPadding;
	const wipePaddingX = hasBackground ? blockPaddingX : 0;
	if (frame.wipe < 1) {
		clipToWipe(ctx, inkLeft - wipePaddingX, inkRight + wipePaddingX, margin, box, frame.wipe);
	}

	const paint = textPaint;
	paint.placed = placed;
	paint.baseAlpha = frame.opacity;
	paint.runsByLine = placed.map((entry) => lineRuns(entry.line, entry.left, alphas, measure));
	paint.fontPx = fontPx;
	paint.lineHeight = lineHeight;
	paint.scaleFactor = scaleFactor;
	paint.firstY = firstY;
	paint.inkLeft = inkLeft;
	paint.inkRight = inkRight;
	paint.blockPadding = blockPadding;
	paint.blockPaddingX = blockPaddingX;

	if (hasBackground) {
		paintTextBackground(ctx, style, fx, paint);
	}
	paintTextLayers(ctx, style, fx, paint);

	ctx.restore();
}
