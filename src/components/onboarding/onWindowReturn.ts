/**
 * Calls `check` whenever the window regains focus or the page becomes visible again, e.g. on
 * coming back from System Settings. Returns the function that stops listening.
 */
export function onWindowReturn(check: () => void): () => void {
	const visible = () => {
		if (document.visibilityState === "visible") check();
	};
	window.addEventListener("focus", check);
	document.addEventListener("visibilitychange", visible);
	return () => {
		window.removeEventListener("focus", check);
		document.removeEventListener("visibilitychange", visible);
	};
}
