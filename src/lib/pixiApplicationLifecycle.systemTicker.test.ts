import type { Application } from "pixi.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const systemTicker = vi.hoisted(() => {
	const ticker = {
		started: true,
		start: vi.fn(() => {
			ticker.started = true;
		}),
		stop: vi.fn(() => {
			ticker.started = false;
		}),
	};
	return ticker;
});

vi.mock("pixi.js", () => ({ Ticker: { system: systemTicker } }));

type Lifecycle = typeof import("./pixiApplicationLifecycle");
let destroyPixiApplication: Lifecycle["destroyPixiApplication"];
let initializePixiApplication: Lifecycle["initializePixiApplication"];
let setPixiApplicationIdle: Lifecycle["setPixiApplicationIdle"];

function createApplication(init: () => Promise<void> = async () => undefined) {
	return {
		init: vi.fn(init),
		destroy: vi.fn(),
		stage: { destroy: vi.fn() },
		renderer: { destroy: vi.fn() },
	} as unknown as Application;
}

describe("Pixi application lifecycle and Ticker.system", () => {
	beforeEach(async () => {
		// A fresh gate per test, so one failure cannot leak leases into the next.
		vi.resetModules();
		({ destroyPixiApplication, initializePixiApplication, setPixiApplicationIdle } =
			await import("./pixiApplicationLifecycle"));
		systemTicker.started = true;
		systemTicker.start.mockClear();
		systemTicker.stop.mockClear();
	});

	it("sleeps Ticker.system while the only application is idle and restores it on destroy", async () => {
		const preview = createApplication();
		await initializePixiApplication(preview, {});
		expect(systemTicker.stop).not.toHaveBeenCalled();

		setPixiApplicationIdle(preview, true);
		expect(systemTicker.started).toBe(false);

		setPixiApplicationIdle(preview, false);
		expect(systemTicker.started).toBe(true);

		setPixiApplicationIdle(preview, true);
		expect(systemTicker.started).toBe(false);

		destroyPixiApplication(preview, "preview");
		expect(systemTicker.started).toBe(true);
		expect(systemTicker.stop).toHaveBeenCalledTimes(2);
		expect(systemTicker.start).toHaveBeenCalledTimes(2);
	});

	it("keeps Ticker.system running for an export renderer while the preview sleeps", async () => {
		const preview = createApplication();
		const exporter = createApplication();
		await initializePixiApplication(preview, {});
		setPixiApplicationIdle(preview, true);
		expect(systemTicker.started).toBe(false);

		await initializePixiApplication(exporter, {});
		expect(systemTicker.started).toBe(true);

		setPixiApplicationIdle(preview, false);
		setPixiApplicationIdle(preview, true);
		expect(systemTicker.started).toBe(true);

		destroyPixiApplication(exporter, "exporter");
		expect(systemTicker.started).toBe(false);

		destroyPixiApplication(preview, "preview");
		expect(systemTicker.started).toBe(true);
	});

	it("does not leave Ticker.system stopped across a preview remount", async () => {
		const first = createApplication();
		await initializePixiApplication(first, {});
		setPixiApplicationIdle(first, true);

		const second = createApplication();
		await initializePixiApplication(second, {});
		destroyPixiApplication(first, "old preview");
		expect(systemTicker.started).toBe(true);

		setPixiApplicationIdle(second, true);
		expect(systemTicker.started).toBe(false);
		destroyPixiApplication(second, "new preview");
		expect(systemTicker.started).toBe(true);
	});

	it("ignores idle marks for applications that failed or were destroyed", async () => {
		const failed = createApplication(async () => {
			throw new Error("No available renderer");
		});
		await expect(initializePixiApplication(failed, {})).rejects.toThrow();
		setPixiApplicationIdle(failed, true);

		const destroyed = createApplication();
		await initializePixiApplication(destroyed, {});
		destroyPixiApplication(destroyed, "destroyed");
		setPixiApplicationIdle(destroyed, true);

		expect(systemTicker.stop).not.toHaveBeenCalled();
		expect(systemTicker.started).toBe(true);
	});

	it("releases an application's claim even when its teardown throws", async () => {
		const preview = createApplication();
		await initializePixiApplication(preview, {});
		setPixiApplicationIdle(preview, true);
		vi.mocked(preview.destroy).mockImplementation(() => {
			throw new Error("context lost");
		});
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

		destroyPixiApplication(preview, "preview");
		expect(warn).toHaveBeenCalledOnce();
		expect(systemTicker.started).toBe(true);
		warn.mockRestore();
	});

	it("drops the claim of a renderer whose teardown was requested mid-initialization", async () => {
		const preview = createApplication();
		await initializePixiApplication(preview, {});
		setPixiApplicationIdle(preview, true);

		// An export renderer that timed out: the caller destroys it before init settles.
		let finishInit = () => undefined;
		const exporter = createApplication(
			() =>
				new Promise<void>((resolve) => {
					finishInit = resolve;
				}),
		);
		const initialized = initializePixiApplication(exporter, {});
		destroyPixiApplication(exporter, "timed-out exporter");
		finishInit();
		await initialized;

		expect(exporter.destroy).toHaveBeenCalledOnce();
		expect(systemTicker.started).toBe(false);
		destroyPixiApplication(preview, "preview");
		expect(systemTicker.started).toBe(true);
	});
});
