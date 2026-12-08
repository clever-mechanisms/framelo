import { applyCursorSettings } from "@/lib/scene/compositor/cursorLayer";
import { preloadCursorAssets } from "@/lib/scene/cursor/cursorAssets";
import type { PixiCursorOverlay } from "@/lib/scene/cursor/cursorRenderer";
import type { CursorSettings } from "@/lib/scene/sceneSettings";

/**
 * Styles the preview's cursor overlay: applies the cursor settings at once, then rasterizes the
 * cursor style and swaps the overlay to it. A style still loading for earlier settings is
 * cancelled.
 */
export class PreviewCursorStyle {
	private cancelLoad: (() => void) | null = null;

	constructor(
		/** The overlay in the scene now (a replaced one is not restyled). */
		private readonly currentOverlay: () => PixiCursorOverlay | null,
		/** A loaded style changed the overlay. */
		private readonly onStyled: () => void,
	) {}

	/** Styles the current overlay from `cursor`; null (renderer not mounted) only cancels. */
	apply(cursor: CursorSettings | null) {
		this.cancel();
		const overlay = this.currentOverlay();
		if (!cursor || !overlay) return;
		let cancelled = false;
		this.cancelLoad = () => {
			cancelled = true;
		};

		applyCursorSettings(overlay, cursor);

		const cursorStyle = cursor.style;
		void (async () => {
			try {
				await preloadCursorAssets(cursorStyle);
			} catch (error) {
				console.warn("Failed to refresh cursor assets for preview:", error);
				return;
			}

			if (cancelled || this.currentOverlay() !== overlay) {
				return;
			}

			overlay.setStyle(cursorStyle);
			overlay.reset();
			this.onStyled();
		})();
	}

	/** Cancels the style still loading, if any. */
	cancel() {
		this.cancelLoad?.();
		this.cancelLoad = null;
	}
}
