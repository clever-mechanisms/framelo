import { useEffect } from "react";
import type { AfterRecordingCardAction } from "@/lib/afterRecording";

const shortcuts: Record<string, AfterRecordingCardAction> = { c: "copy", e: "edit", r: "reveal" };

export function useCardShortcuts(
	busy: boolean,
	run: (action: AfterRecordingCardAction) => void,
	onEscape: () => void,
	collapse: () => void,
) {
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.repeat || busy) return;
			// Option-H produces a different character on macOS, but the physical code stays KeyH.
			if (event.altKey && event.code === "KeyH") collapse();
			else if (event.key === "Escape") onEscape();
			else if (event.metaKey && shortcuts[event.key]) run(shortcuts[event.key]);
			else return;
			event.preventDefault();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [busy, run, onEscape, collapse]);
}
