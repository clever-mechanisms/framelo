/** Promises that resolve when a decoder or encoder queue has room again. */
export class CapacityWaiters {
	private readonly waiters = new Set<() => void>();

	/** Resolves every pending `wait()`. */
	notify(): void {
		if (this.waiters.size === 0) {
			return;
		}

		const waiters = [...this.waiters];
		this.waiters.clear();
		for (const resolve of waiters) {
			resolve();
		}
	}

	/**
	 * Resolves on the next `notify()`, or after `timeoutMs` when given: a safety net in case
	 * nothing ever notifies (callers re-check their queue after every wake-up).
	 */
	wait(timeoutMs?: number): Promise<void> {
		return new Promise<void>((resolve) => {
			if (timeoutMs === undefined) {
				this.waiters.add(resolve);
				return;
			}

			const wake = () => {
				clearTimeout(timer);
				this.waiters.delete(wake);
				resolve();
			};
			const timer = setTimeout(wake, timeoutMs);
			this.waiters.add(wake);
		});
	}
}
