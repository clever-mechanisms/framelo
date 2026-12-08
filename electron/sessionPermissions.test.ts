import { beforeEach, describe, expect, it, vi } from "vitest";

type DisplayMediaHandler = (
	request: Partial<Electron.DisplayMediaRequestHandlerHandlerRequest>,
	callback: (streams: unknown) => void,
) => Promise<void>;

const HUD_URL = "http://localhost:5173/?windowType=hud-overlay";

const mocks = vi.hoisted(() => ({
	displayMediaHandler: null as DisplayMediaHandler | null,
	frameOwners: new Map<unknown, unknown>(),
	hudWebContents: null as unknown,
	resolveDisplayMediaSource: vi.fn(),
	beginHudCaptureProtection: vi.fn(),
}));
vi.mock("electron", () => ({
	desktopCapturer: { getSources: vi.fn() },
	webContents: { fromFrame: (frame: unknown) => mocks.frameOwners.get(frame) },
	session: {
		defaultSession: {
			setDisplayMediaRequestHandler: (handler: DisplayMediaHandler) => {
				mocks.displayMediaHandler = handler;
			},
		},
	},
}));
vi.mock("./appWindow", () => ({
	RENDERER_INDEX_HTML: "/Applications/Framelo.app/dist/index.html",
	VITE_DEV_SERVER_URL: "http://localhost:5173/",
}));
vi.mock("./e2eGuard", () => ({ IS_E2E_RUN: false, installE2eSessionGuards: vi.fn() }));
vi.mock("./hudOverlayCaptureProtection", () => ({
	beginHudCaptureProtection: mocks.beginHudCaptureProtection,
}));
vi.mock("./hudOverlayState", () => ({
	getHudOverlayWindow: () => ({ webContents: mocks.hudWebContents }),
}));
vi.mock("./ipc/handlers", () => ({ getSelectedSourceId: () => "screen:1:0" }));
vi.mock("./ipc/sources/sourceMapping", () => ({
	resolveDisplayMediaSource: mocks.resolveDisplayMediaSource,
}));
vi.mock("./rendererServer", () => ({ getPackagedRendererBaseUrl: () => null }));

import { installDisplayMediaRequestHandler } from "./sessionPermissions";

function frame(overrides: Record<string, unknown> = {}) {
	return { url: HUD_URL, parent: null, isDestroyed: () => false, ...overrides };
}

/** A window whose main frame is `mainFrame`; `isHud` makes it the HUD overlay. */
function windowWithMainFrame(mainFrame: object, isHud: boolean) {
	const contents = { mainFrame, isDestroyed: () => false };
	mocks.frameOwners.set(mainFrame, contents);
	if (isHud) mocks.hudWebContents = contents;
	return contents;
}

async function requestDisplayMedia(
	request: Partial<Electron.DisplayMediaRequestHandlerHandlerRequest>,
) {
	const callback = vi.fn();
	await mocks.displayMediaHandler?.(
		{ securityOrigin: "http://localhost:5173", videoRequested: true, ...request },
		callback,
	);
	return callback.mock.calls[0]?.[0];
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.frameOwners.clear();
	mocks.hudWebContents = null;
	mocks.resolveDisplayMediaSource.mockResolvedValue({ id: "screen:1:0", name: "Screen 1" });
	installDisplayMediaRequestHandler();
});

describe("display media requests", () => {
	it("grants the HUD's main frame the pre-selected source as a plain { id, name }", async () => {
		const hudFrame = frame();
		windowWithMainFrame(hudFrame, true);

		const streams = await requestDisplayMedia({ frame: hudFrame as never });

		expect(streams).toEqual({ video: { id: "screen:1:0", name: "Screen 1" } });
		expect(mocks.beginHudCaptureProtection).toHaveBeenCalledOnce();
	});

	it.each([
		["a missing frame", () => null],
		[
			"a destroyed HUD frame",
			() => windowWithMainFrame(frame({ isDestroyed: () => true }), true).mainFrame,
		],
		["another window's main frame", () => windowWithMainFrame(frame(), false).mainFrame],
		[
			"a subframe inside the HUD",
			() => {
				const child = frame({ parent: frame() });
				windowWithMainFrame(frame(), true);
				mocks.frameOwners.set(child, mocks.hudWebContents);
				return child;
			},
		],
		[
			"a HUD frame showing an untrusted document",
			() =>
				windowWithMainFrame(
					frame({ url: "https://example.com/?windowType=hud-overlay" }),
					true,
				).mainFrame,
		],
	])("denies %s", async (_label, makeFrame) => {
		const streams = await requestDisplayMedia({ frame: makeFrame() as never });

		expect(streams).toEqual({});
		expect(mocks.resolveDisplayMediaSource).not.toHaveBeenCalled();
		expect(mocks.beginHudCaptureProtection).not.toHaveBeenCalled();
	});

	it("denies audio-only requests from the HUD", async () => {
		const hudFrame = frame();
		windowWithMainFrame(hudFrame, true);

		expect(
			await requestDisplayMedia({ frame: hudFrame as never, videoRequested: false }),
		).toEqual({});
	});

	it("answers with no stream when the selected source cannot be resolved", async () => {
		const hudFrame = frame();
		windowWithMainFrame(hudFrame, true);
		mocks.resolveDisplayMediaSource.mockResolvedValue(null);

		expect(await requestDisplayMedia({ frame: hudFrame as never })).toEqual({});
	});
});
