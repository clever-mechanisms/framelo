import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
	chooseRecorderBarDensity,
	RECORDER_BAR_EDGE_MARGIN,
	type RecorderBarDensity,
	type RecorderBarLabelKind,
	type RecorderBarLabelMeasure,
} from "../recorderBarDensity";

/** Marks a label the density measures; `data-bar-label-measure` marks its text when nested. */
export const BAR_LABEL_ATTRIBUTE = "data-bar-label";

function measureLabels(bar: HTMLElement): RecorderBarLabelMeasure[] {
	return Array.from(bar.querySelectorAll<HTMLElement>(`[${BAR_LABEL_ATTRIBUTE}]`)).map(
		(label) => {
			const text = label.querySelector<HTMLElement>("[data-bar-label-measure]") ?? label;
			return {
				kind: label.getAttribute(BAR_LABEL_ATTRIBUTE) as RecorderBarLabelKind,
				naturalWidth: text.scrollWidth,
			};
		},
	);
}

/**
 * The bar's border-box width, with fractions: offsetWidth rounds, which lets a
 * bar half a pixel too wide pass as fitting. Like offsetWidth, it ignores the
 * bar's layout-animation transform.
 */
function measureBarWidth(bar: HTMLElement): number {
	const style = getComputedStyle(bar);
	const width = Number.parseFloat(style.width);
	if (!Number.isFinite(width)) return bar.offsetWidth;
	if (style.boxSizing === "border-box") return width;
	return [
		style.paddingLeft,
		style.paddingRight,
		style.borderLeftWidth,
		style.borderRightWidth,
	].reduce((total, value) => total + (Number.parseFloat(value) || 0), width);
}

/**
 * Picks how much label text the idle recorder bar shows so it fits the HUD
 * window. Measures after every render (labels change with devices, source and
 * locale) and on window or bar resizes (fonts loading), before paint, so nothing
 * flickers. Call it before useHudBarDrag: resize callbacks run in subscription
 * order and the fitted bar must be in the DOM before the drag hook clamps it.
 */
export function useRecorderBarDensity(barRef: RefObject<HTMLElement | null>, enabled: boolean) {
	const [density, setDensity] = useState<RecorderBarDensity>("full");
	const densityRef = useRef(density);
	densityRef.current = density;

	const update = useCallback(() => {
		const bar = barRef.current;
		if (!bar || !enabled) return;
		const next = chooseRecorderBarDensity({
			barWidth: measureBarWidth(bar),
			availableWidth: window.innerWidth - RECORDER_BAR_EDGE_MARGIN * 2,
			current: densityRef.current,
			labels: measureLabels(bar),
		});
		if (next !== densityRef.current) setDensity(next);
	}, [barRef, enabled]);

	useLayoutEffect(update);

	useEffect(() => {
		const bar = barRef.current;
		if (!bar || !enabled) return;
		// Outside React's commit a state update is deferred; flush it so later
		// resize listeners measure the refitted bar.
		const updateNow = () => flushSync(update);
		const observer =
			typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateNow);
		observer?.observe(bar);
		window.addEventListener("resize", updateNow);
		return () => {
			observer?.disconnect();
			window.removeEventListener("resize", updateNow);
		};
	}, [barRef, enabled, update]);

	return density;
}
