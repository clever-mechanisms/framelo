import {
	createEditorHistoryStack,
	type EditorHistoryStack,
	resetEditorHistoryStack,
} from "@/lib/project/editorHistory";

/**
 * The undo history's stack, held by the store so opening a source can start it over. The
 * history hook (`useEditorHistory`) records and steps through it and listens for resets to
 * refresh its Undo and Redo buttons.
 */
export class EditorUndoHistory {
	readonly stack: EditorHistoryStack = createEditorHistoryStack();
	/** True while an undo or redo step is being applied (the next record skips it). */
	applying = false;
	private batchDepth = 0;
	private batchPushed = false;
	private readonly resetListeners = new Set<() => void>();

	/** Coalesces continuous drag/slider updates into one undo entry until the returned finisher runs. */
	beginBatch(): () => void {
		if (this.batchDepth === 0) this.batchPushed = false;
		this.batchDepth++;
		let ended = false;
		return () => {
			if (ended) return;
			ended = true;
			this.batchDepth = Math.max(0, this.batchDepth - 1);
			if (this.batchDepth === 0) this.batchPushed = false;
		};
	}

	shouldCoalesce(): boolean {
		return this.batchDepth > 0 && this.batchPushed;
	}

	markRecorded(): void {
		if (this.batchDepth > 0) this.batchPushed = true;
	}

	/** Empties the history (a new source or project). */
	reset(): void {
		resetEditorHistoryStack(this.stack);
		this.applying = false;
		this.batchDepth = 0;
		this.batchPushed = false;
		for (const listener of this.resetListeners) listener();
	}

	/** Calls `listener` after each reset; returns the unsubscribe. */
	onReset(listener: () => void): () => void {
		this.resetListeners.add(listener);
		return () => this.resetListeners.delete(listener);
	}
}
