import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { installDesktopBridgeOverrides } from "../bridge";

const FIXTURES = path.join(import.meta.dirname, "../fixtures");

/**
 * How long the editor may take to show its first clip: a fresh dev server transforms the whole
 * editor for the first page of each worker, which takes far longer on a busy machine.
 */
export const EDITOR_LOAD_TIMEOUT = 45_000;

/**
 * Keeps every media element silent: whatever the editor does, a play() starts muted at volume 0.
 * Headless Chromium already runs with --mute-audio; this keeps headed runs silent too.
 */
export async function silenceMedia(page: Page) {
	await page.addInitScript(() => {
		const proto = HTMLMediaElement.prototype;
		const muted = Object.getOwnPropertyDescriptor(proto, "muted")!;
		const volume = Object.getOwnPropertyDescriptor(proto, "volume")!;
		Object.defineProperty(proto, "muted", {
			...muted,
			set() {
				muted.set!.call(this, true);
			},
		});
		Object.defineProperty(proto, "volume", {
			...volume,
			set() {
				volume.set!.call(this, 0);
			},
		});
		const play = proto.play;
		const started = new Set<HTMLMediaElement>();
		proto.play = function (this: HTMLMediaElement) {
			muted.set!.call(this, true);
			volume.set!.call(this, 0);
			started.add(this);
			return play.call(this);
		};
		Object.assign(window, { startedMedia: started });
	});
}

/** Whether a media element whose source names `path` is playing (always silently). */
export function isPlayingMedia(page: Page, path: string) {
	return page.evaluate((path) => {
		const started = (window as unknown as { startedMedia: Set<HTMLMediaElement> }).startedMedia;
		return [...started].some(
			(media) =>
				decodeURIComponent(media.currentSrc).includes(path) && !media.paused && media.muted,
		);
	}, path);
}

/**
 * Serves local files the way the app's media protocol does: `getLocalMediaUrl(path)` answers
 * with a legacy loopback URL (`/video?path=…`, still recognised as local media), and requests
 * for it get the fixture mapped to that path. Unmapped paths are 404s, like a missing file.
 */
export async function serveLocalMedia(page: Page, files: Record<string, string>) {
	await page.route(/\/video\?path=/, async (route) => {
		const filePath = new URL(route.request().url()).searchParams.get("path") ?? "";
		const fixture = files[filePath];
		if (!fixture) return route.fulfill({ status: 404, body: "" });
		const contentType = fixture.endsWith(".mp4") ? "video/mp4" : "audio/mp4";
		return route.fulfill({
			status: 200,
			contentType,
			body: fs.readFileSync(path.join(FIXTURES, fixture)),
		});
	});
	await installDesktopBridgeOverrides(page, () => {
		window.electronAPI.getLocalMediaUrl = async (filePath: string) => ({
			success: true,
			url: `${location.origin}/video?path=${encodeURIComponent(filePath)}`,
		});
	});
}

/** A smooth, repeatable waveform (two bursts with silence between) for the bridge to report. */
function syntheticPeaks(count: number, seed = 1) {
	return Array.from({ length: count }, (_, index) => {
		const phase = index / count;
		const burst = phase < 0.4 || phase > 0.6 ? 1 : 0.05;
		return burst * (0.5 + 0.45 * Math.sin(index * 0.37 * seed));
	});
}

/** Answers waveform requests for `paths` with synthetic peaks; others have no audio track. */
export async function installWaveformPeaks(page: Page, paths: string[], durationMs: number) {
	await installDesktopBridgeOverrides(
		page,
		({ paths, durationMs, peaks }) => {
			window.electronAPI.getAudioWaveformPeaks = async (filePath: string) => {
				const requested = JSON.parse(
					document.documentElement.dataset.waveformRequests ?? "[]",
				) as string[];
				document.documentElement.dataset.waveformRequests = JSON.stringify([
					...requested,
					filePath,
				]);
				if (!paths.includes(filePath)) return { success: false, error: "No such file" };
				return { success: true, peaks: new Float32Array(peaks), durationMs };
			};
		},
		{ paths, durationMs, peaks: syntheticPeaks(600) },
	);
}

/** How many pixels of a canvas hold ink (are not transparent): 0 for a blank canvas. */
export function inkedPixels(canvas: Locator) {
	return canvas.evaluate((node) => {
		const element = node as HTMLCanvasElement;
		const context = element.getContext("2d");
		if (!context || element.width === 0 || element.height === 0) return 0;
		const { data } = context.getImageData(0, 0, element.width, element.height);
		let inked = 0;
		for (let index = 3; index < data.length; index += 4) if (data[index] > 0) inked++;
		return inked;
	});
}

/** Flips a HeroUI switch by its visible control, as a pointer user does. */
export async function toggleSwitch(page: Page, name: string) {
	const control = page.getByRole("switch", { name, exact: true });
	await page
		.locator('[data-slot="switch"]')
		.filter({ has: control })
		.locator('[data-slot="switch-control"]')
		.click();
}
