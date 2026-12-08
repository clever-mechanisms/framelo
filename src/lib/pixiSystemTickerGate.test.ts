import { Ticker } from "pixi.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPixiSystemTickerGate } from "./pixiSystemTickerGate";

function createTicker(started = true) {
	const ticker = {
		started,
		start: vi.fn(() => {
			ticker.started = true;
		}),
		stop: vi.fn(() => {
			ticker.started = false;
		}),
	};
	return ticker;
}

describe("Pixi system ticker gate", () => {
	it("stops the ticker when the only consumer sleeps and starts it on wake", () => {
		const ticker = createTicker();
		const gate = createPixiSystemTickerGate(() => ticker);
		const lease = gate.acquire();
		expect(ticker.stop).not.toHaveBeenCalled();

		lease.setIdle(true);
		expect(ticker.started).toBe(false);

		lease.setIdle(true);
		expect(ticker.stop).toHaveBeenCalledTimes(1);

		lease.setIdle(false);
		expect(ticker.started).toBe(true);
		expect(ticker.start).toHaveBeenCalledTimes(1);
	});

	it("keeps the ticker running while any other consumer is awake", () => {
		const ticker = createTicker();
		const gate = createPixiSystemTickerGate(() => ticker);
		const preview = gate.acquire();
		const exporter = gate.acquire();

		preview.setIdle(true);
		expect(ticker.stop).not.toHaveBeenCalled();

		exporter.release();
		expect(ticker.started).toBe(false);

		const remountedPreview = gate.acquire();
		expect(ticker.started).toBe(true);

		remountedPreview.setIdle(true);
		expect(ticker.started).toBe(false);

		// Both previews idle: waking either restarts the shared ticker.
		preview.setIdle(false);
		expect(ticker.started).toBe(true);
		preview.setIdle(true);
		expect(ticker.started).toBe(false);
	});

	it("restores the ticker when the last idle consumer is released", () => {
		const ticker = createTicker();
		const gate = createPixiSystemTickerGate(() => ticker);
		const first = gate.acquire();
		const second = gate.acquire();
		first.setIdle(true);
		second.setIdle(true);
		expect(ticker.started).toBe(false);

		first.release();
		expect(ticker.started).toBe(false);
		second.release();
		expect(ticker.started).toBe(true);

		// A released lease is inert.
		second.setIdle(false);
		second.setIdle(true);
		second.release();
		expect(ticker.started).toBe(true);
		expect(ticker.stop).toHaveBeenCalledTimes(1);
	});

	it("never starts a ticker it did not stop", () => {
		const ticker = createTicker(false);
		const gate = createPixiSystemTickerGate(() => ticker);
		const lease = gate.acquire();
		lease.setIdle(true);
		lease.setIdle(false);
		lease.release();
		expect(ticker.start).not.toHaveBeenCalled();
		expect(ticker.stop).not.toHaveBeenCalled();
	});

	it("does not touch the ticker for consumers that never sleep", () => {
		const getTicker = vi.fn(() => createTicker());
		const gate = createPixiSystemTickerGate(getTicker);
		gate.acquire().release();
		expect(getTicker).not.toHaveBeenCalled();
	});

	describe("driving Pixi's Ticker", () => {
		afterEach(() => {
			vi.unstubAllGlobals();
		});

		function createSystemTicker() {
			const requestAnimationFrame = vi.fn(() => 1);
			const cancelAnimationFrame = vi.fn();
			vi.stubGlobal("requestAnimationFrame", requestAnimationFrame);
			vi.stubGlobal("cancelAnimationFrame", cancelAnimationFrame);
			// Configured like `Ticker.system`, with a renderer's scheduler listening.
			const ticker = new Ticker();
			ticker.autoStart = true;
			ticker.add(() => undefined);
			return { ticker, requestAnimationFrame, cancelAnimationFrame };
		}

		it("cancels the pending animation frame while idle and requests one on wake", () => {
			const { ticker, requestAnimationFrame, cancelAnimationFrame } = createSystemTicker();
			expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
			const gate = createPixiSystemTickerGate(() => ticker);
			const preview = gate.acquire();

			preview.setIdle(true);
			expect(cancelAnimationFrame).toHaveBeenCalledTimes(1);

			preview.setIdle(false);
			expect(requestAnimationFrame).toHaveBeenCalledTimes(2);
			ticker.destroy();
		});

		it("re-pauses after a renderer created during sleep autostarts the ticker", () => {
			const { ticker, cancelAnimationFrame } = createSystemTicker();
			const gate = createPixiSystemTickerGate(() => ticker);
			const preview = gate.acquire();
			preview.setIdle(true);

			// The new renderer's scheduler registers on the stopped ticker, which autostarts it.
			ticker.add(() => undefined);
			expect(ticker.started).toBe(true);
			const exporter = gate.acquire();
			expect(ticker.started).toBe(true);

			exporter.release();
			expect(ticker.started).toBe(false);
			expect(cancelAnimationFrame).toHaveBeenCalledTimes(2);

			preview.release();
			expect(ticker.started).toBe(true);
			ticker.destroy();
		});
	});
});
