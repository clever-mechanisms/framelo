/**
 * Follows a horizontal drag on the timeline (the playhead, a keyframe): `onMove` on every
 * mousemove, `onEnd` on mouseup, with the ew-resize cursor meanwhile. Returns the cleanup.
 */
export function followTimelineDrag(
	onMove: (event: MouseEvent) => void,
	onEnd: () => void,
): () => void {
	const handleMouseUp = () => {
		onEnd();
		document.body.style.cursor = "";
	};

	window.addEventListener("mousemove", onMove);
	window.addEventListener("mouseup", handleMouseUp);
	document.body.style.cursor = "ew-resize";

	return () => {
		window.removeEventListener("mousemove", onMove);
		window.removeEventListener("mouseup", handleMouseUp);
		document.body.style.cursor = "";
	};
}
