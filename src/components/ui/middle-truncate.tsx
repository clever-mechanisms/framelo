import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const ELLIPSIS = "…";
/** The longest last word kept whole after the cut; a longer one keeps only its end. */
const MAX_TAIL_WORD = 16;
/** Letters kept before the extension when the last word is too long to keep whole. */
const FALLBACK_TAIL_LETTERS = 6;

/**
 * The end a cut name keeps: its last word and the extension ("testing.mp4"), so the tail never
 * starts mid-word. A name whose last word is very long keeps a few letters and the extension.
 */
export function middleTruncateTail(text: string): string {
	const extension = /\.[\p{L}\p{N}]{1,6}$/u.exec(text)?.[0] ?? "";
	const stem = text.slice(0, text.length - extension.length);
	// Dots stay inside a word: "at 10.15.32.mp4" keeps "10.15.32.mp4".
	const lastBreak = Math.max(stem.lastIndexOf(" "), stem.lastIndexOf("_"), stem.lastIndexOf("-"));
	const word = stem.slice(lastBreak + 1);
	if (lastBreak > 0 && word.length > 0 && word.length <= MAX_TAIL_WORD) {
		return word + extension;
	}
	return stem.slice(-FALLBACK_TAIL_LETTERS) + extension;
}

/**
 * Cuts the middle of `text` so it fits `width`: as much of the start as fits, an ellipsis right
 * after it, then the tail. `measure` returns a string's rendered width.
 */
export function fitMiddleTruncate(
	text: string,
	width: number,
	measure: (value: string) => number,
): string {
	if (width <= 0 || measure(text) <= width) return text;
	const tail = middleTruncateTail(text);
	const head = text.slice(0, text.length - tail.length);
	const cut = (count: number) => `${head.slice(0, count).trimEnd()}${ELLIPSIS}${tail}`;
	// Not even one letter of the start fits beside the tail: leave it to the CSS end cut.
	if (head.length === 0 || measure(cut(1)) > width) return text;
	let low = 1;
	let high = head.length - 1;
	while (low < high) {
		const mid = Math.ceil((low + high) / 2);
		if (measure(cut(mid)) <= width) low = mid;
		else high = mid - 1;
	}
	return cut(low);
}

let measureContext: CanvasRenderingContext2D | null | undefined;

function textMeasurer(element: HTMLElement): ((value: string) => number) | null {
	if (measureContext === undefined) {
		measureContext = document.createElement("canvas").getContext("2d");
	}
	const context = measureContext;
	if (!context) return null;
	const style = getComputedStyle(element);
	context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
	if ("letterSpacing" in context) context.letterSpacing = style.letterSpacing;
	return (value) => context.measureText(value).width;
}

/**
 * A single-line file name that keeps its end visible and cuts the middle when it doesn't fit
 * (RULES.md "Truncation"): "A rather long project…testing.mp4". Put the full path in the
 * parent's `title`. It fills its container's width.
 */
export function MiddleTruncate({ text, className }: { text: string; className?: string }) {
	const ref = useRef<HTMLSpanElement>(null);
	const [shown, setShown] = useState(text);

	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		let cancelled = false;
		const fit = () => {
			if (cancelled) return;
			const measure = textMeasurer(element);
			// A pixel of slack for rounding between canvas and layout; CSS still ellipsizes
			// the end if a measurement comes out short.
			setShown(measure ? fitMiddleTruncate(text, element.clientWidth - 1, measure) : text);
		};
		fit();
		const observer = new ResizeObserver(fit);
		observer.observe(element);
		// The first measurement can use a fallback font while the app font loads.
		void document.fonts?.ready.then(fit);
		return () => {
			cancelled = true;
			observer.disconnect();
		};
	}, [text]);

	// An invisible, zero-height copy of the full name shares the grid cell, so the element's
	// intrinsic width is always the full name's. In a shrink-to-fit container (a toast's
	// description) the cut text would otherwise shrink the container, which would cut it again.
	return (
		<span ref={ref} className={cn("grid w-full min-w-0", className)}>
			<span className="col-start-1 row-start-1 min-w-0 truncate">{shown}</span>
			<span
				aria-hidden="true"
				className="invisible col-start-1 row-start-1 h-0 overflow-hidden whitespace-nowrap"
			>
				{text}
			</span>
		</span>
	);
}

/** The last segment of a file path. */
export function fileNameOf(path: string): string {
	return path.split("/").pop() || path;
}
