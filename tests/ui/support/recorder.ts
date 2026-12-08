/**
 * A fake desktop for recorder-bar flows: Chromium's fake camera and microphone (never real
 * devices, and the fake tone is only recorded, never played), a canvas standing in for the
 * desktop capture, and a main process that keeps the files it is sent in memory. Every call the
 * recorder makes to main lands in `window.__recorder.calls`, and every saved file in
 * `window.__recorder.files`, for `recorderCalls` and `savedFile` to read back.
 */
import { expect, type Page } from "@playwright/test";
import { installDesktopBridge } from "../bridge";

/** Chromium's fake media devices, with audio output muted on top. */
export const FAKE_MEDIA_LAUNCH_OPTIONS = {
	args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--mute-audio"],
};

/** What the fake macOS capture helper answers; results are merged over success defaults. */
type FakeNativeCapture = {
	start?: Record<string, unknown>;
	stop?: Record<string, unknown>;
	/** What main recovers after a failed stop or an interruption (nothing by default). */
	recover?: Record<string, unknown>;
	diagnostics?: Record<string, unknown>;
	/** The answer to "keep the interrupted recording?". */
	keepInterrupted?: boolean;
	discardFails?: boolean;
};

export type FakeDesktop = {
	microphone?: boolean;
	systemAudio?: boolean;
	webcam?: boolean;
	countdown?: number;
	/** The countdown window was cancelled. */
	countdownCancelled?: boolean;
	source?: { id: string; name: string; display_id?: string };
	/** What getSources reports now (the browser backend re-resolves `screen:` sources). */
	liveSources?: { id: string; name: string; display_id?: string }[];
	/** Main can't open a file stream, so chunks stay in the renderer. */
	streamUnavailable?: boolean;
	/** Main fails to save the screen recording with this message. */
	storeFailure?: string;
	/** Main fails to save the webcam file with this message. */
	webcamStoreFailure?: string;
	/** System audio capture is refused for the source. */
	systemAudioUnavailable?: boolean;
	microphoneDenied?: boolean;
	/** The camera can't be opened (in use by another app, or unplugged). */
	cameraUnavailable?: boolean;
	/** Main fails to save the microphone sidecar with this message. */
	microphoneStoreFailure?: string;
	/** Preferences > Recording opens the after-recording card instead of the editor. */
	afterRecordingCard?: boolean;
	/** Preferences > Developer's audio lab microphone profile ("raw", "processed", …). */
	microphoneProfile?: string;
	/** Main has grown the HUD window to the work area (as it does for the floating camera). */
	fullWorkArea?: boolean;
	/** The macOS capture helper; without it takes go through the browser backend. */
	native?: FakeNativeCapture;
};

export const NATIVE_VIDEO = "/recordings/native.mp4";

type RecorderState = {
	calls: string[];
	files: Record<string, Blob>;
	micOptions: Record<string, unknown> | null;
	nativeOptions: Record<string, unknown> | null;
};

/** The page side of the fake desktop (serialized into an init script, so self-contained). */
function fakeDesktopScript({
	desktop,
	nativeVideo,
}: {
	desktop: FakeDesktop;
	nativeVideo: string;
}) {
	const state: RecorderState = { calls: [], files: {}, micOptions: null, nativeOptions: null };
	Object.assign(window, { __recorder: state });
	const call = (entry: string) => state.calls.push(entry);
	const ok = (entry: string, result: Record<string, unknown> = {}) => {
		call(entry);
		return { success: true, ...result };
	};
	const realGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);

	function desktopStream(withAudio: boolean) {
		const canvas = document.createElement("canvas");
		canvas.width = 640;
		canvas.height = 360;
		const context = canvas.getContext("2d") as CanvasRenderingContext2D;
		let frame = 0;
		setInterval(() => {
			context.fillStyle = `hsl(${(frame++ * 12) % 360} 70% 50%)`;
			context.fillRect(0, 0, 640, 360);
		}, 33);
		const stream = canvas.captureStream(30);
		if (withAudio) {
			// A synthetic "system audio" track; it feeds a stream, never the speakers.
			const audio = new AudioContext();
			const destination = audio.createMediaStreamDestination();
			audio.createOscillator().connect(destination);
			stream.addTrack(destination.stream.getAudioTracks()[0]);
		}
		return stream;
	}

	async function getUserMedia(constraints: {
		audio?: unknown;
		video?: { mandatory?: { chromeMediaSourceId?: string } } | boolean;
	}) {
		const video = constraints.video;
		if (typeof video === "object" && video.mandatory) {
			const withAudio = Boolean(constraints.audio);
			call(`capture:${video.mandatory.chromeMediaSourceId}:${withAudio ? "audio" : "video"}`);
			if (withAudio && desktop.systemAudioUnavailable) {
				throw new DOMException("No system audio", "NotReadableError");
			}
			return desktopStream(withAudio);
		}
		if (video) {
			if (desktop.cameraUnavailable)
				throw new DOMException("Camera in use", "NotReadableError");
			return realGetUserMedia({ video: true });
		}
		if (desktop.microphoneDenied)
			throw new DOMException("Permission denied", "NotAllowedError");
		call("microphone");
		return realGetUserMedia({ audio: true });
	}

	Object.defineProperties(navigator.mediaDevices, {
		enumerateDevices: {
			value: async () => [
				{ deviceId: "mic-1", kind: "audioinput", label: "Fake Microphone", groupId: "g1" },
				{ deviceId: "cam-1", kind: "videoinput", label: "Fake Camera", groupId: "g2" },
			],
		},
		getUserMedia: { value: getUserMedia },
	});

	const streams = new Map<string, Blob[]>();
	const save = (path: string, parts: BlobPart[]) => {
		state.files[path] = new Blob(parts);
		call(`saved:${path}`);
		return path;
	};
	const stored = (fileName: string, parts: BlobPart[]) => {
		const failure = fileName.includes("-webcam")
			? desktop.webcamStoreFailure
			: desktop.storeFailure;
		if (failure) return { success: false, message: failure };
		return { success: true, path: save(`/recordings/${fileName}`, parts) };
	};
	window.electronAPI ??= {} as Window["electronAPI"];
	const api = window.electronAPI;
	Object.assign(api, {
		getCountdownDelay: async () => ({ success: true, delay: desktop.countdown ?? 0 }),
		getRecordingPreferences: async () => ({
			success: true,
			microphoneEnabled: Boolean(desktop.microphone),
			microphoneDeviceId: desktop.microphone ? "mic-1" : undefined,
			webcamEnabled: Boolean(desktop.webcam),
			webcamDeviceId: desktop.webcam ? "cam-1" : undefined,
			systemAudioEnabled: Boolean(desktop.systemAudio),
		}),
		...(desktop.source && { getSelectedSource: async () => desktop.source }),
		...(desktop.liveSources && { getSources: async () => desktop.liveSources }),
		getMaxDisplayRefreshRate: async () => 60,
		getRecordingAudioLabConfig: async () => ({
			success: true,
			enabled: Boolean(desktop.microphoneProfile),
			browserMicrophoneProfile: desktop.microphoneProfile,
			requestedBrowserMicrophoneProfile: desktop.microphoneProfile,
		}),
		startCountdown: async (seconds: number) =>
			ok(`countdown:${seconds}`, { cancelled: Boolean(desktop.countdownCancelled) }),
		setRecordingState: async (recording: boolean) => call(`recording:${recording}`),
		pauseCursorCapture: async () => ok("cursor-paused"),
		resumeCursorCapture: async () => ok("cursor-resumed"),
		openRecordingFileStream: async (fileName: string) => {
			if (desktop.streamUnavailable) return { success: false, error: "Disk unavailable" };
			streams.set(fileName, []);
			return { success: true, streamId: fileName };
		},
		appendRecordingFileStream: async (streamId: string, chunk: ArrayBuffer) => {
			streams.get(streamId)?.push(new Blob([chunk]));
			return { success: true };
		},
		closeRecordingFileStream: async (streamId: string, fileName: string) =>
			stored(fileName, streams.get(streamId) ?? []),
		discardRecordingFileStream: async (streamId: string) => ok(`discarded:${streamId}`),
		storeRecordedVideo: async (data: ArrayBuffer, fileName: string) => stored(fileName, [data]),
		storeMicrophoneSidecar: async (
			data: ArrayBuffer,
			videoPath: string,
			options: Record<string, unknown>,
		) => {
			if (desktop.microphoneStoreFailure) {
				return { success: false, error: desktop.microphoneStoreFailure };
			}
			state.micOptions = options;
			return { success: true, path: save(`${videoPath}.mic.webm`, [data]) };
		},
		setCurrentVideoPath: async (path: string) => call(`video:${path}`),
		setCurrentRecordingSession: async (session: { videoPath: string; webcamPath?: string }) =>
			call(`session:${session.videoPath}+${session.webcamPath}`),
		finishRecording: async () => {
			call("finish");
			return { view: desktop.afterRecordingCard ? "card" : "editor" };
		},
		markAfterRecordingReady: async (path: string) => call(`card-ready:${path}`),
		hudOverlayClose: () => call("hud-closed"),
		openSourceSelector: async () => call("source-selector"),
		pickCaptureTarget: async () => {
			call("pick-source");
			return { success: false, canceled: true };
		},
		getHudOverlayBarLayout: async () => ({
			x: 0,
			y: 0,
			epoch: 1,
			fullWorkArea: Boolean(desktop.fullWorkArea),
		}),
		hudOverlayDrag: (phase: string) => call(`drag:${phase}`),
		hudOverlaySetIgnoreMouse: async (ignore: boolean) => {
			document.documentElement.dataset.mousePassthrough = String(ignore);
			return { success: true };
		},
		onGlobalHotkey: (callback: (action: string) => void) => {
			Object.assign(window, { __globalHotkey: callback });
			return () => undefined;
		},
	});

	const native = desktop.native;
	if (!native) return;
	Object.assign(api, {
		startNativeScreenRecording: async (_source: unknown, options: Record<string, unknown>) => {
			state.nativeOptions = options;
			return ok("native-start", native.start);
		},
		pauseNativeScreenRecording: async () => ok("native-pause"),
		resumeNativeScreenRecording: async () => ok("native-resume"),
		stopNativeScreenRecording: async () =>
			ok("native-stop", { path: nativeVideo, ...native.stop }),
		recoverNativeScreenRecording: async () =>
			ok("native-recover", { success: false, ...native.recover }),
		discardNativeScreenRecording: async () =>
			ok("native-discard", { success: !native.discardFails }),
		deleteRecordingFile: async (path: string) => ok(`deleted:${path}`),
		getLastNativeCaptureDiagnostics: async () => ({
			success: true,
			diagnostics: native.diagnostics ?? null,
		}),
		confirmKeepInterruptedRecording: async () => {
			call("asked-keep");
			return native.keepInterrupted ?? true;
		},
		onRecordingInterrupted: (
			callback: (state: { reason: string; message: string }) => void,
		) => {
			Object.assign(window, { __interruptRecording: callback });
			return () => undefined;
		},
	});
}

/** The recorder bar on a fake desktop: the browser capture backend, or `native`'s helper. */
export async function installFakeDesktop(page: Page, desktop: FakeDesktop = {}) {
	await installDesktopBridge(page);
	await page.addInitScript(fakeDesktopScript, { desktop, nativeVideo: NATIVE_VIDEO });
}

function recorderState(page: Page) {
	return page.evaluate(() => {
		const { calls, micOptions, nativeOptions } = (
			window as unknown as { __recorder: RecorderState }
		).__recorder;
		return { calls, micOptions, nativeOptions };
	});
}

/** The calls the recorder made to main so far, in order. */
export async function recorderCalls(page: Page) {
	return (await recorderState(page)).calls;
}

/** The microphone sidecar options main received. */
export async function microphoneSidecarOptions(page: Page) {
	return (await recorderState(page)).micOptions;
}

/** The options the recorder started the capture helper with. */
export async function nativeStartOptions(page: Page) {
	return (await recorderState(page)).nativeOptions;
}

/** Waits until the recorder has made `expected` calls (each a string or pattern), in order. */
export async function expectRecorderCalls(page: Page, expected: (string | RegExp)[]) {
	await expect
		.poll(async () => {
			const calls = await recorderCalls(page);
			let from = 0;
			for (const want of expected) {
				const index = calls.findIndex(
					(entry, i) =>
						i >= from && (typeof want === "string" ? entry === want : want.test(entry)),
				);
				if (index === -1) return `missing ${want} in ${calls.join(", ")}`;
				from = index + 1;
			}
			return "ok";
		})
		.toBe("ok");
}

/** A file main saved, decoded in a muted, never-played media element. */
export function savedFile(page: Page, path: string) {
	return page.evaluate(async (path) => {
		const blob = (window as unknown as { __recorder: RecorderState }).__recorder.files[path];
		if (!blob) return null;
		const media = document.createElement(path.endsWith(".mic.webm") ? "audio" : "video");
		media.muted = true;
		media.preload = "metadata";
		media.src = URL.createObjectURL(blob);
		await new Promise((resolve, reject) => {
			media.onloadedmetadata = resolve;
			media.onerror = () => reject(new Error(`Could not decode ${path}`));
		});
		const video = media as HTMLVideoElement;
		return {
			size: blob.size,
			duration: media.duration,
			width: video.videoWidth ?? 0,
			height: video.videoHeight ?? 0,
		};
	}, path);
}

/** The recorder bar's controls while a take runs. */
export const recordingControls = (page: Page) =>
	page.getByRole("group", { name: "Recording controls" });

/** The recorder bar's Record button. */
export const recordButton = (page: Page) =>
	page.getByRole("button", { name: "Record", exact: true });

/** Collects the messages of `alert`s the recorder shows (and dismisses them). */
export function collectAlerts(page: Page) {
	const alerts: string[] = [];
	page.on("dialog", (dialog) => {
		alerts.push(dialog.message());
		void dialog.dismiss();
	});
	return alerts;
}

/** A system-wide shortcut fired (main relays it to the recorder bar). */
export function pressGlobalHotkey(page: Page, action: string) {
	return page.evaluate(
		(action) =>
			(window as unknown as { __globalHotkey: (action: string) => void }).__globalHotkey(
				action,
			),
		action,
	);
}

/** Main reports that the native capture was interrupted. */
export function interruptRecording(page: Page, reason: string, message: string) {
	return page.evaluate(
		(state) =>
			(
				window as unknown as { __interruptRecording: (state: object) => void }
			).__interruptRecording(state),
		{ reason, message },
	);
}
