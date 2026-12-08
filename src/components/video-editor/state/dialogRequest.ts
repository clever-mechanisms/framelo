import { useSyncExternalStore } from "react";

/**
 * Opens a dialog from outside it. The dialog component subscribes to its request (and keeps its
 * own form state), so opening or closing it re-renders the dialog, not the editor root.
 */
export class DialogRequest<Args = undefined> {
	private request: { args: Args } | null = null;
	private readonly listeners = new Set<() => void>();

	/** Opens the dialog with `args` (what it shows or restores). */
	open(args: Args): void {
		this.request = { args };
		this.emit();
	}

	close(): void {
		if (this.request === null) return;
		this.request = null;
		this.emit();
	}

	readonly subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	};

	/** The open request, or null while the dialog is closed. */
	readonly getSnapshot = (): { args: Args } | null => this.request;

	isOpen(): boolean {
		return this.request !== null;
	}

	private emit(): void {
		for (const listener of this.listeners) listener();
	}
}

/**
 * A dialog that answers: `ask` opens it and returns a promise `answer` settles (closing it).
 * Asking again settles the previous question with `dismissed` first.
 */
export class PromptRequest<Args, Result> extends DialogRequest<Args> {
	private settle: ((result: Result) => void) | null = null;

	constructor(private readonly dismissed: Result) {
		super();
	}

	readonly ask = (args: Args): Promise<Result> => {
		this.settle?.(this.dismissed);
		return new Promise<Result>((resolve) => {
			this.settle = resolve;
			this.open(args);
		});
	};

	readonly answer = (result: Result): void => {
		const settle = this.settle;
		this.settle = null;
		this.close();
		settle?.(result);
	};
}

/** The dialog's open request (null while closed); re-renders on open and close. */
export function useDialogRequest<Args>(dialog: DialogRequest<Args>): { args: Args } | null {
	return useSyncExternalStore(dialog.subscribe, dialog.getSnapshot);
}
