import { Ticker } from "pixi.js";

/**
 * Pixi 8 keeps a global `Ticker.system` requestAnimationFrame loop running for as long as any
 * renderer exists. In this app its only listeners are each renderer's `SchedulerSystem`
 * (renderable GC, every 30 s, measured against the renderer's last render time) and the
 * `EventsTicker` hover refresh (a no-op here: nothing uses `eventMode: "dynamic"`). Neither does
 * useful work while no Pixi renderer is drawing, so the loop can sleep when every renderer is idle.
 *
 * `Ticker.shared` is deliberately left alone: it has no listeners (no rAF) unless a `VideoSource`
 * falls back to it when `requestVideoFrameCallback` is unavailable, and then it must keep running.
 */

/** The part of a Pixi `Ticker` the gate drives. */
export interface PausableTicker {
	readonly started: boolean;
	start(): void;
	stop(): void;
}

/** One consumer's claim on the system ticker. Leases start awake. */
export interface PixiSystemTickerLease {
	/** An idle lease no longer keeps the system ticker running. */
	setIdle(idle: boolean): void;
	/** Drops the claim; releasing the last lease restores the ticker if the gate paused it. */
	release(): void;
}

export interface PixiSystemTickerGate {
	acquire(): PixiSystemTickerLease;
}

/**
 * Pauses the ticker only while at least one lease exists and every lease is idle. The ticker is
 * read lazily, so leases that never go idle never touch it.
 */
export function createPixiSystemTickerGate(getTicker: () => PausableTicker): PixiSystemTickerGate {
	let leaseCount = 0;
	let awakeCount = 0;
	let pausedByGate = false;

	const sync = () => {
		const shouldPause = leaseCount > 0 && awakeCount === 0;
		if (shouldPause === pausedByGate) return;

		const ticker = getTicker();
		if (shouldPause) {
			// Never "restore" a ticker that was not running when we found it.
			if (!ticker.started) return;
			ticker.stop();
			pausedByGate = true;
			return;
		}

		pausedByGate = false;
		if (!ticker.started) ticker.start();
	};

	return {
		acquire() {
			let released = false;
			let idle = false;
			leaseCount += 1;
			awakeCount += 1;
			sync();

			return {
				setIdle(nextIdle) {
					if (released || nextIdle === idle) return;
					idle = nextIdle;
					awakeCount += idle ? -1 : 1;
					sync();
				},
				release() {
					if (released) return;
					released = true;
					leaseCount -= 1;
					if (!idle) awakeCount -= 1;
					sync();
				},
			};
		},
	};
}

/** The gate for this window's `Ticker.system`. */
export const pixiSystemTickerGate = createPixiSystemTickerGate(() => Ticker.system);
