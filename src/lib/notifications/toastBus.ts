export interface ToastNotificationOptions {
	id?: string | number;
	duration?: number;
}

export type ToastErrorHandler = (message: string, options?: ToastNotificationOptions) => void;

let errorHandler: ToastErrorHandler | null = null;

/**
 * Registers the UI toast layer so non-component code (hooks, services) can emit error toasts
 * without importing `src/components/ui/toast`.
 */
export function registerToastErrorHandler(handler: ToastErrorHandler): () => void {
	errorHandler = handler;
	return () => {
		if (errorHandler === handler) {
			errorHandler = null;
		}
	};
}

/** Emits an error toast through the registered UI toast handler, if mounted/loaded. */
export function notifyToastError(message: string, options?: ToastNotificationOptions): void {
	errorHandler?.(message, options);
}
