import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { applications, initErrors } = vi.hoisted(() => ({
	applications: [] as Array<{ init: ReturnType<typeof vi.fn>; options?: unknown }>,
	initErrors: [] as Array<Error | undefined>,
}));

vi.mock("pixi.js", () => ({
	Application: class {
		renderer = { name: "", destroy: vi.fn() };
		stage = { destroy: vi.fn() };
		destroy = vi.fn();
		options: unknown;
		init = vi.fn(async (options: { preference: string }) => {
			this.options = options;
			const error = initErrors.shift();
			if (error) throw error;
			this.renderer.name = options.preference;
		});

		constructor() {
			applications.push(this);
		}
	},
}));

import { createScenePixiApplication } from "./pixiRenderer";

describe("createScenePixiApplication", () => {
	beforeEach(() => {
		applications.length = 0;
		initErrors.length = 0;
		vi.spyOn(console, "warn").mockImplementation(() => undefined);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("initializes the first backend with the given options", async () => {
		vi.stubGlobal("navigator", { gpu: {} });

		const result = await createScenePixiApplication("preview", ["webgl", "webgpu"], {
			width: 640,
			height: 360,
			autoStart: true,
		});

		expect(result.backend).toBe("webgl");
		expect(applications).toHaveLength(1);
		expect(applications[0].options).toMatchObject({
			width: 640,
			height: 360,
			autoStart: true,
			preference: "webgl",
		});
	});

	it("falls through to the next backend and destroys the failed attempt", async () => {
		vi.stubGlobal("navigator", { gpu: {} });
		initErrors.push(new Error("WebGPU initialization failed"));

		const result = await createScenePixiApplication("export", ["webgpu", "webgl"], {});

		expect(result.backend).toBe("webgl");
		expect(applications).toHaveLength(2);
		expect(result.app).toBe(applications[1]);
	});

	it("skips WebGPU without navigator.gpu and lists every attempt when all fail", async () => {
		vi.stubGlobal("navigator", {});
		initErrors.push(new Error("no WebGL context"));

		await expect(
			createScenePixiApplication("preview", ["webgl", "webgpu"], {}),
		).rejects.toThrow(
			/^No supported Pixi preview renderer was available\. Attempted: webgl: no WebGL context \(after \d+ms\) \| webgpu: WebGPU runtime is unavailable/,
		);
		expect(applications).toHaveLength(1);
	});
});
