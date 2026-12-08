import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	cancelForwardFrameSourceMock,
	destroyForwardFrameSourceMock,
	getForwardFrameAtTimeMock,
	initializeForwardFrameSourceMock,
	resolveMediaElementSourceMock,
} = vi.hoisted(() => ({
	cancelForwardFrameSourceMock: vi.fn(),
	destroyForwardFrameSourceMock: vi.fn(async () => undefined),
	getForwardFrameAtTimeMock: vi.fn(async () => null),
	initializeForwardFrameSourceMock: vi.fn(async () => undefined),
	resolveMediaElementSourceMock: vi.fn(async () => ({
		src: "blob:webcam",
		revoke: vi.fn(),
	})),
}));

vi.mock("../forwardFrameSource", () => ({
	ForwardFrameSource: class {
		cancel = cancelForwardFrameSourceMock;
		destroy = destroyForwardFrameSourceMock;
		getFrameAtTime = getForwardFrameAtTimeMock;
		initialize = initializeForwardFrameSourceMock;
	},
}));

vi.mock("../localMediaSource", () => ({
	resolveMediaElementSource: resolveMediaElementSourceMock,
}));

import { ExportWebcamSource } from "./webcamSource";

type WebcamSourceInternals = ExportWebcamSource & {
	forwardFrameSource: unknown;
	videoElement: unknown;
};

function createMockVideo(overrides: Record<string, unknown> = {}) {
	return {
		duration: 5,
		readyState: 2,
		videoWidth: 640,
		videoHeight: 360,
		muted: true,
		loop: true,
		playsInline: true,
		preload: "auto",
		src: "",
		currentTime: 0,
		seeking: false,
		load: vi.fn(),
		pause: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		...overrides,
	};
}

describe("ExportWebcamSource media-element fallback", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		initializeForwardFrameSourceMock.mockResolvedValue(undefined);
		getForwardFrameAtTimeMock.mockResolvedValue(null);
		resolveMediaElementSourceMock.mockResolvedValue({
			src: "blob:webcam",
			revoke: vi.fn(),
		});

		Object.assign(globalThis, {
			window: {
				clearTimeout,
				setTimeout,
			},
			HTMLMediaElement: {
				HAVE_CURRENT_DATA: 2,
			},
			cancelAnimationFrame: vi.fn(),
			requestAnimationFrame: vi.fn((callback: FrameRequestCallback) => {
				callback(0);
				return 1;
			}),
			document: {
				createElement: vi.fn((tag: string) => {
					if (tag !== "video") {
						throw new Error(`Unexpected element requested in test: ${tag}`);
					}
					return createMockVideo();
				}),
			},
		});
	});

	it("falls back to media-element webcam sync when packet streaming fails after initialize", async () => {
		getForwardFrameAtTimeMock.mockRejectedValueOnce(
			new Error("readAVPacket pipeline failed: Failed after 3 attempts"),
		);
		const source = new ExportWebcamSource("file:///tmp/webcam.webm", {
			timeOffsetMs: 0,
		}) as WebcamSourceInternals;

		await source.open();
		await expect(source.sync(1)).resolves.toBeUndefined();

		expect(cancelForwardFrameSourceMock).toHaveBeenCalled();
		expect(destroyForwardFrameSourceMock).toHaveBeenCalled();
		expect(resolveMediaElementSourceMock).toHaveBeenCalledWith("file:///tmp/webcam.webm");
		expect(source.forwardFrameSource).toBeNull();
		expect(source.videoElement).toBeTruthy();
	});

	it("tears down the media-element fallback when readiness times out", async () => {
		vi.useFakeTimers();
		const revoke = vi.fn();
		getForwardFrameAtTimeMock.mockRejectedValueOnce(
			new Error("readAVPacket pipeline failed: Failed after 3 attempts"),
		);
		resolveMediaElementSourceMock.mockResolvedValueOnce({
			src: "blob:webcam-timeout",
			revoke,
		});
		Object.assign((globalThis as typeof globalThis & { window: object }).window, {
			clearTimeout,
			setTimeout,
		});
		(globalThis as unknown as { document: { createElement: unknown } }).document.createElement =
			vi.fn(() =>
				createMockVideo({
					duration: Number.NaN,
					readyState: 0,
					videoWidth: 0,
					videoHeight: 0,
				}),
			);

		try {
			const source = new ExportWebcamSource("file:///tmp/webcam.webm", {
				timeOffsetMs: 0,
			}) as WebcamSourceInternals;

			await source.open();
			const syncPromise = source.sync(1);

			await vi.advanceTimersByTimeAsync(5_001);
			await expect(syncPromise).resolves.toBeUndefined();

			expect(cancelForwardFrameSourceMock).toHaveBeenCalled();
			expect(destroyForwardFrameSourceMock).toHaveBeenCalled();
			expect(revoke).toHaveBeenCalled();
			expect(source.forwardFrameSource).toBeNull();
			expect(source.videoElement).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});
});
