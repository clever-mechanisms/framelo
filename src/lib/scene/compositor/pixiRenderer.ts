import { Application } from "pixi.js";
import {
	destroyPixiApplication,
	initializePixiApplicationWithTimeout,
	isCanvasRenderer,
	type PixiRendererBackend,
} from "@/lib/pixiApplicationLifecycle";

type PixiInitOptions = NonNullable<Parameters<Application["init"]>[0]>;

const PIXI_RENDERER_INIT_TIMEOUT_MS = 8_000;
const CANVAS_RENDERER_NOT_IMPLEMENTED_HINT = "canvasrenderer is not yet implemented";
const NO_RENDERER_HINT = "no available renderer";

interface PixiRendererAttempt {
	backend: PixiRendererBackend;
	message: string;
}

export interface ScenePixiApplication {
	app: Application;
	backend: PixiRendererBackend;
}

function toErrorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (typeof error === "string") return error;
	if (typeof error === "number" || typeof error === "boolean" || typeof error === "bigint") {
		return String(error);
	}
	// Plain objects would only stringify to "[object Object]".
	return "Unknown renderer init error";
}

function isKnownRendererUnavailableError(error: unknown): boolean {
	const message = toErrorMessage(error).toLowerCase();
	return (
		message.includes(CANVAS_RENDERER_NOT_IMPLEMENTED_HINT) || message.includes(NO_RENDERER_HINT)
	);
}

/**
 * Creates the Pixi application that composes a scene (the preview's or an export's), on the
 * first backend in `backendOrder` that initializes in time. A failed attempt is destroyed
 * before the next one starts; when every backend fails, the error lists each attempt.
 *
 * @param label - Names the renderer in logs and in the error ("preview", "export").
 */
export async function createScenePixiApplication(
	label: string,
	backendOrder: readonly PixiRendererBackend[],
	options: Omit<PixiInitOptions, "preference">,
): Promise<ScenePixiApplication> {
	const attempts: PixiRendererAttempt[] = [];

	for (const backend of backendOrder) {
		if (backend === "webgpu" && !(typeof navigator !== "undefined" && "gpu" in navigator)) {
			attempts.push({
				backend,
				message: "WebGPU runtime is unavailable in this environment.",
			});
			continue;
		}

		const app = new Application();
		const initStarted = typeof performance === "undefined" ? Date.now() : performance.now();
		const elapsedMs = () =>
			Math.round(
				(typeof performance === "undefined" ? Date.now() : performance.now()) - initStarted,
			);
		try {
			const actualBackend = await initializePixiApplicationWithTimeout(
				app,
				{ ...options, preference: backend },
				PIXI_RENDERER_INIT_TIMEOUT_MS,
				backend,
			);
			if (isCanvasRenderer(app)) {
				throw new Error(
					`Renderer initialized with unsupported fallback backend after ${elapsedMs()}ms: ${app.renderer.constructor?.name ?? "unknown"}`,
				);
			}
			return { app, backend: actualBackend };
		} catch (error) {
			const elapsed = elapsedMs();
			attempts.push({
				backend,
				message: `${toErrorMessage(error)} (after ${elapsed}ms)`,
			});
			const reason = isKnownRendererUnavailableError(error)
				? "renderer backend unavailable in this runtime"
				: "renderer init failed";
			console.warn(
				`[SceneCompositor] ${backend} ${label} renderer unavailable (${reason}) after ${elapsed}ms; trying next backend:`,
				error,
			);
			destroyPixiApplication(app, `${backend} ${label} renderer initialization`);
		}
	}

	const details = attempts.map((attempt) => `${attempt.backend}: ${attempt.message}`).join(" | ");
	throw new Error(`No supported Pixi ${label} renderer was available. Attempted: ${details}`);
}
