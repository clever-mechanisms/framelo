export interface HudInteractiveBounds {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

export function mergeHudInteractiveBounds(
	bounds: Array<HudInteractiveBounds | null | undefined>,
): HudInteractiveBounds | null {
	const [first, ...rest] = bounds.filter((value) => value != null);
	if (!first) {
		return null;
	}

	return rest.reduce(
		(merged, current) => ({
			left: Math.min(merged.left, current.left),
			top: Math.min(merged.top, current.top),
			right: Math.max(merged.right, current.right),
			bottom: Math.max(merged.bottom, current.bottom),
		}),
		first,
	);
}

export function shouldRestoreHudMousePassthroughAfterDrag(
	bounds: HudInteractiveBounds | null,
	clientX: number,
	clientY: number,
): boolean {
	if (!bounds) {
		return true;
	}

	return (
		clientX < bounds.left ||
		clientX > bounds.right ||
		clientY < bounds.top ||
		clientY > bounds.bottom
	);
}
