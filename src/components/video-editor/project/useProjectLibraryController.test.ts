import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RenderTimeline } from "@/lib/scene/editTimeline";
import { DEFAULT_AUTO_CAPTION_SETTINGS } from "@/lib/scene/model/captions";
import { normalizeSceneSettings } from "@/lib/scene/sceneSettings";
import { useProjectLibraryController } from "./useProjectLibraryController";

const SETTINGS = normalizeSceneSettings({
	shadowIntensity: 0.4,
	showCursor: false,
	zoomClassicMode: true,
	zoomEngine: "legacy",
});

const renderer = vi.hoisted(() => ({
	instances: [] as Array<{
		config: Record<string, unknown>;
		initialize: ReturnType<typeof vi.fn>;
		renderFrame: ReturnType<typeof vi.fn>;
		destroy: ReturnType<typeof vi.fn>;
	}>,
	initError: null as Error | null,
}));

vi.mock("@/lib/exporter/frameRenderer", () => ({
	FrameRenderer: class {
		config: Record<string, unknown>;
		initialize = vi.fn(async () => {
			if (renderer.initError) throw renderer.initError;
		});
		renderFrame = vi.fn(async () => {});
		getCanvas = vi.fn(() => ({ toDataURL: () => "data:image/png;base64,thumb" }));
		destroy = vi.fn();
		constructor(config: Record<string, unknown>) {
			this.config = config;
			renderer.instances.push(this);
		}
	},
}));

/** A detached <video> that loads and seeks as soon as it is asked to. */
class FakeVideo {
	muted = false;
	preload = "";
	crossOrigin: string | null = null;
	onloadeddata: (() => void) | null = null;
	onseeked: (() => void) | null = null;
	onerror: (() => void) | null = null;
	#src = "";
	get src() {
		return this.#src;
	}
	set src(value: string) {
		this.#src = value;
		queueMicrotask(() => this.onloadeddata?.());
	}
	set currentTime(_value: number) {
		queueMicrotask(() => this.onseeked?.());
	}
	removeAttribute() {}
	load() {}
}

class FakeVideoFrame {
	static closed = 0;
	constructor(
		readonly source: unknown,
		readonly init: { timestamp: number },
	) {}
	close() {
		FakeVideoFrame.closed += 1;
	}
}

type Params = Parameters<typeof useProjectLibraryController>[0];

function captureThumbnail(params: Params) {
	let result: ReturnType<typeof useProjectLibraryController> | undefined;
	function Probe() {
		result = useProjectLibraryController(params);
		return null;
	}
	renderToStaticMarkup(createElement(Probe));
	if (!result) throw new Error("hook did not render");
	return result.captureProjectThumbnail();
}

function makeParams(): Params {
	return {
		project: {
			setProjectLibraryEntries: vi.fn(),
			setProjectLibraryLoading: vi.fn(),
		} as never,
		appearance: {
			settings: SETTINGS,
			resolvedWebcamVideoUrl: null,
		} as never,
		videoPlaybackRef: {
			current: {
				video: { videoWidth: 1920, videoHeight: 1080, currentSrc: "file:///rec.mp4" },
				containerRef: { current: { clientWidth: 1280, clientHeight: 720 } },
			},
		} as never,
		effectiveShowCursor: true,
		renderTimelineRef: { current: renderTimeline() },
	};
}

/** The timeline the export renders: one clip at 2x over source 1-5 s. */
function renderTimeline(): RenderTimeline {
	return {
		clipRegions: [{ id: "clip-1", startMs: 0, endMs: 2_000, sourceStartMs: 1_000, speed: 2 }],
		trimRegions: [],
		zoomRegions: [],
		annotationRegions: [],
		audioRegions: [],
		autoCaptions: [],
		autoCaptionSettings: DEFAULT_AUTO_CAPTION_SETTINGS,
		speedRegions: [{ id: "clip-speed-clip-1", startMs: 1_000, endMs: 5_000, speed: 2 }],
		cursorTelemetry: [{ timeMs: 0, cx: 0.5, cy: 0.5 }],
		keystrokeOverlay: null,
	};
}

describe("captureProjectThumbnail", () => {
	beforeEach(() => {
		renderer.instances.length = 0;
		renderer.initError = null;
		FakeVideoFrame.closed = 0;
		vi.stubGlobal("window", { setTimeout, clearTimeout });
		vi.stubGlobal("document", { createElement: () => new FakeVideo() });
		vi.stubGlobal("VideoFrame", FakeVideoFrame);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("renders the first clip frame with the export renderer and tears it down", async () => {
		await expect(captureThumbnail(makeParams())).resolves.toBe("data:image/png;base64,thumb");

		expect(renderer.instances).toHaveLength(1);
		const [instance] = renderer.instances;
		expect(instance.config).toMatchObject({
			timelineEffects: true,
			preferredRenderBackend: "webgl",
			videoWidth: 1920,
			videoHeight: 1080,
			previewWidth: 1280,
			previewHeight: 720,
			webcamUrl: null,
		});
		// The editor's scene, with this session's cursor visibility, like the MP4 export.
		const settings = instance.config.settings as typeof SETTINGS;
		expect(settings).toEqual({ ...SETTINGS, cursor: { ...SETTINGS.cursor, show: true } });
		expect(settings.frame).toBe(SETTINGS.frame);
		expect(settings.camera).toBe(SETTINGS.camera);
		expect(instance.renderFrame).toHaveBeenCalledWith(
			expect.any(FakeVideoFrame),
			1_000_000,
			1_000_000,
			undefined,
			0,
		);
		expect(instance.destroy).toHaveBeenCalledTimes(1);
		expect(FakeVideoFrame.closed).toBe(1);
	});

	it("renders the timeline the export renders, read from the editor when the capture runs", async () => {
		const params = makeParams();
		const latest = renderTimeline();
		params.renderTimelineRef.current = latest;

		await captureThumbnail(params);

		expect(renderer.instances[0].config.timeline).toBe(latest);
	});

	it("falls back to no thumbnail when the renderer fails, still releasing it", async () => {
		renderer.initError = new Error("no GPU");
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

		await expect(captureThumbnail(makeParams())).resolves.toBeNull();

		expect(renderer.instances[0].destroy).toHaveBeenCalledTimes(1);
		expect(FakeVideoFrame.closed).toBe(1);
		expect(warn).toHaveBeenCalledWith(
			"Unable to render thumbnail from composed frame:",
			renderer.initError,
		);
		warn.mockRestore();
	});

	it("resolves a webcam still resolving in the editor to its media URL", async () => {
		const getLocalMediaUrl = vi.fn(async () => ({
			success: true,
			url: "http://127.0.0.1:1234/video?path=cam",
		}));
		vi.stubGlobal("window", { setTimeout, clearTimeout, electronAPI: { getLocalMediaUrl } });
		const params = makeParams();
		params.appearance = {
			settings: { ...SETTINGS, webcam: { ...SETTINGS.webcam, sourcePath: "/cam.mov" } },
			resolvedWebcamVideoUrl: null,
		} as never;

		await captureThumbnail(params);

		expect(getLocalMediaUrl).toHaveBeenCalledWith("/cam.mov");
		expect(renderer.instances[0].config.webcamUrl).toBe("http://127.0.0.1:1234/video?path=cam");
	});
});
