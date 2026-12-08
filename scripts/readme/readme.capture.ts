// Films the README animations from the renderer (no Electron), with the demo recording that
// render-demo-recording.mjs made: no personal data, nothing on this Mac is touched.
// Each test leaves raw frames plus an ffmpeg concat list in scripts/readme/.out/<name>/;
// scripts/make-readme-animations.sh turns them into .github/assets/*.webp.
import fs from "node:fs";
import path from "node:path";
import { type CDPSession, expect, type Locator, type Page, test } from "@playwright/test";
import { installDesktopBridge, installDesktopBridgeOverrides } from "../../tests/ui/bridge";

const OUT = path.resolve("scripts/readme/.out");

// ---------------------------------------------------------------------------------------------
// Filming: a CDP screencast keeps every painted frame with its timestamp.

class Film {
	private frames: { file: string; at: number }[] = [];
	private constructor(
		private cdp: CDPSession,
		private dir: string,
	) {}

	static async start(page: Page, name: string) {
		const dir = path.join(OUT, name);
		fs.rmSync(dir, { recursive: true, force: true });
		fs.mkdirSync(path.join(dir, "raw"), { recursive: true });
		const cdp = await page.context().newCDPSession(page);
		const film = new Film(cdp, dir);
		cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
			const file = path.join(
				dir,
				"raw",
				`${String(film.frames.length).padStart(5, "0")}.png`,
			);
			fs.writeFileSync(file, Buffer.from(data, "base64"));
			film.frames.push({ file, at: metadata.timestamp ?? Date.now() / 1000 });
			void cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
		});
		await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
		return film;
	}

	/** Stops filming; `crop` is an ffmpeg crop in CSS pixels, applied when encoding. */
	async stop(crop?: { x: number; y: number; width: number; height: number }) {
		await this.cdp.send("Page.stopScreencast");
		const end = Date.now() / 1000;
		const lines = this.frames.flatMap((frame, index) => {
			const next = this.frames[index + 1]?.at ?? end;
			return [
				`file '${frame.file}'`,
				`duration ${Math.max(0.001, next - frame.at).toFixed(4)}`,
			];
		});
		lines.push(`file '${this.frames.at(-1)?.file}'`);
		fs.writeFileSync(path.join(this.dir, "frames.txt"), `${lines.join("\n")}\n`);
		if (crop)
			fs.writeFileSync(
				path.join(this.dir, "crop.txt"),
				`crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}`,
			);
		const seconds = (end - (this.frames[0]?.at ?? end)).toFixed(1);
		console.log(`${path.basename(this.dir)}: ${this.frames.length} frames over ${seconds}s`);
	}
}

// ---------------------------------------------------------------------------------------------
// A visible pointer: the screencast doesn't draw the mouse, so the page draws one that follows it.

async function installPointer(page: Page) {
	await page.addInitScript(() => {
		if (window.top !== window) return;
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="26" height="30" viewBox="0 0 26 30"><path d="M3 2.5v21.2l5.1-4.9 3.3 7.6 3.6-1.6-3.2-7.4h7.1z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
		const pointer = document.createElement("div");
		pointer.innerHTML = svg;
		Object.assign(pointer.style, {
			position: "fixed",
			left: "0",
			top: "0",
			zIndex: "2147483647",
			pointerEvents: "none",
			display: "none",
			filter: "drop-shadow(0 1px 2px rgb(0 0 0 / 0.35))",
			transformOrigin: "3px 2px",
			transition: "scale 90ms ease-out",
		});
		const place = (event: MouseEvent) => {
			pointer.style.display = "block";
			pointer.style.translate = `${event.clientX - 3}px ${event.clientY - 2}px`;
			if (!pointer.isConnected) document.documentElement.append(pointer);
		};
		window.addEventListener("mousemove", place, true);
		const press = (scale: string) => () => {
			pointer.style.scale = scale;
		};
		window.addEventListener("mousedown", press("0.86"), true);
		window.addEventListener("mouseup", press("1"), true);
	});
}

const mouse = { x: 0, y: 0 };

/** Moves the mouse along an eased path at screen speed, so the film sees it travel. */
async function glide(page: Page, x: number, y: number, ms = 650) {
	const from = { ...mouse };
	const steps = Math.max(1, Math.round(ms / 16));
	for (let i = 1; i <= steps; i++) {
		const t = i / steps;
		const k = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
		mouse.x = from.x + (x - from.x) * k;
		mouse.y = from.y + (y - from.y) * k;
		await page.mouse.move(mouse.x, mouse.y);
		await page.waitForTimeout(16);
	}
}

async function glideClick(target: Locator, ms?: number) {
	const page = target.page();
	await target.scrollIntoViewIfNeeded();
	const box = (await target.boundingBox())!;
	await glide(page, box.x + box.width / 2, box.y + box.height / 2, ms);
	await page.waitForTimeout(140);
	await page.mouse.down();
	await page.waitForTimeout(90);
	await page.mouse.up();
}

async function park(page: Page, x: number, y: number) {
	mouse.x = x;
	mouse.y = y;
	await page.mouse.move(x, y);
}

// ---------------------------------------------------------------------------------------------
// The editor with the demo recording, as if it had just been recorded.

async function openDemoEditor(page: Page) {
	const samples = JSON.parse(fs.readFileSync(path.join(OUT, "demo.cursor.json"), "utf8"));
	const events = JSON.parse(fs.readFileSync(path.join(OUT, "demo.keystrokes.json"), "utf8"));
	await installDesktopBridge(page);
	await installDesktopBridgeOverrides(
		page,
		({ samples, events }) => {
			const api = window.electronAPI as unknown as Record<string, unknown>;
			const videoPath = `${location.origin}/scripts/readme/.out/demo.mp4`;
			api.getCurrentVideoPath = async () => ({ success: true, path: videoPath });
			api.getCurrentRecordingSession = async () => ({
				success: true,
				session: { videoPath },
			});
			api.getCursorTelemetry = async () => ({ success: true, samples });
			api.getKeystrokeTelemetry = async () => ({ success: true, events });
		},
		{ samples, events },
	);
	await page.goto("/?windowType=editor");
	await expect(page.locator("[data-inspector-panel]").first()).toBeVisible({ timeout: 30000 });
	await expect(page.locator('[data-variant="clip"]').first()).toBeVisible({ timeout: 30000 });
	await expect(page.getByText(/suggested zoom/).first()).toBeVisible({ timeout: 30000 });
}

const rail = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });
const windowFrame = (page: Page, name: string) =>
	page.locator("aside").getByRole("row", { name, exact: true });

test("result: the exported video", async ({ page }) => {
	test.setTimeout(170000);
	await page.exposeFunction("__saveExport", (b64: string) => {
		fs.writeFileSync(path.join(OUT, "result.mp4"), Buffer.from(b64, "base64"));
	});
	await page.addInitScript(() => {
		// Init scripts run in no set order; the bridge keeps what is already on electronAPI.
		window.electronAPI ??= {} as typeof window.electronAPI;
		window.electronAPI.saveExportedVideo = async (data: ArrayBuffer) => {
			const bytes = new Uint8Array(data);
			let binary = "";
			for (let i = 0; i < bytes.length; i += 0x8000)
				binary += String.fromCodePoint(...bytes.subarray(i, i + 0x8000));
			await (window as unknown as { __saveExport(b64: string): Promise<void> }).__saveExport(
				btoa(binary),
			);
			return { success: true, path: "/Users/demo/Movies/Launch board.mp4" };
		};
	});
	await openDemoEditor(page);
	await windowFrame(page, "macOS").click();
	await rail(page, "Keys").click();
	await page.getByRole("switch", { name: "Show keystrokes" }).click({ force: true });
	await page.getByRole("button", { name: "Export", exact: true }).click();
	const sheet = page.getByRole("dialog", { name: "Export", exact: true });
	await sheet.getByRole("button", { name: "Export video", exact: true }).click();
	await expect(sheet).toHaveCount(0, { timeout: 160000 });
	expect(fs.existsSync(path.join(OUT, "result.mp4"))).toBe(true);
});

test("editor: pick a look, add a window frame, play", async ({ page }) => {
	test.setTimeout(120000);
	await installPointer(page);
	await openDemoEditor(page);
	await park(page, 1010, 470);
	await page.waitForTimeout(1200);

	const film = await Film.start(page, "editor");
	await page.mouse.move(mouse.x + 1, mouse.y);
	await page.waitForTimeout(900);
	await glideClick(page.getByRole("button", { name: /Dusk/ }).first(), 800);
	await page.waitForTimeout(1100);
	const frame = windowFrame(page, "macOS");
	await frame.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
	await page.waitForTimeout(700);
	await glideClick(frame, 700);
	await page.waitForTimeout(1100);
	await glideClick(page.getByRole("button", { name: "Play", exact: true }).first(), 800);
	await glide(page, 1180, 645, 600);
	await page.waitForTimeout(10400);
	await film.stop();
});

test("recorder: choose a microphone, record, pause, stop", async ({ page }) => {
	test.setTimeout(90000);
	await installPointer(page);
	await installDesktopBridge(page);
	await page.addInitScript(() => {
		Object.defineProperties(navigator.mediaDevices, {
			enumerateDevices: {
				value: async () => [
					{ deviceId: "mic-1", kind: "audioinput", label: "MacBook Pro Microphone" },
					{ deviceId: "mic-2", kind: "audioinput", label: "Studio Display Microphone" },
					{ deviceId: "cam-1", kind: "videoinput", label: "FaceTime HD Camera" },
				],
			},
		});
		Object.assign(window.electronAPI, {
			getSelectedSource: async () => ({ id: "window:101:0", name: "Orbit — Launch board" }),
			getCountdownDelay: async () => ({ success: true, delay: 0 }),
			startNativeScreenRecording: async () => ({ success: true }),
			stopNativeScreenRecording: async () => ({ success: true, path: "/pending.mp4" }),
			pauseNativeScreenRecording: async () => ({ success: true }),
			resumeNativeScreenRecording: async () => ({ success: true }),
			setRecordingState: async () => undefined,
			switchToEditor: async () => undefined,
		});
		// The bar floats over the desktop: a wallpaper with the demo app open behind it.
		addEventListener("DOMContentLoaded", () => {
			if (window.top !== window) return;
			const style = document.createElement("style");
			style.textContent = `
				html { background: #1d2433 url(/wallpapers/sequoia-blue.jpg) center / cover !important; }
				body, #root { background: transparent !important; }
				#readme-desktop { position: fixed; z-index: -1; left: 50%; top: 150px; width: 1600px; height: 1000px;
					margin-left: -800px; transform: scale(0.6); transform-origin: top center; border: 0;
					border-radius: 18px; box-shadow: 0 30px 80px rgb(0 0 0 / 0.35), 0 0 0 1px rgb(0 0 0 / 0.12); }`;
			const app = document.createElement("iframe");
			app.id = "readme-desktop";
			app.src = "/scripts/readme/demo-screen.html";
			document.head.append(style);
			document.body.prepend(app);
		});
	});
	await page.goto("/?windowType=hud-overlay");
	const setup = page.getByRole("group", { name: "Recording setup" });
	await expect(setup.getByRole("button", { name: /Orbit/ })).toBeEnabled({ timeout: 15000 });
	await page.waitForTimeout(800);
	const bar = (await setup.boundingBox())!;
	await park(page, bar.x + bar.width / 2 + 40, bar.y - 140);

	const film = await Film.start(page, "recorder");
	await page.mouse.move(mouse.x + 1, mouse.y);
	await page.waitForTimeout(700);
	await glideClick(setup.getByRole("button", { name: /^Mic/ }).first(), 700);
	await page.waitForTimeout(700);
	await glideClick(page.getByText("MacBook Pro Microphone", { exact: true }), 600);
	await page.waitForTimeout(700);
	// The menu stays open for another pick; a click on the desktop closes it.
	await glide(page, mouse.x + 260, mouse.y - 40, 500);
	await page.mouse.down();
	await page.mouse.up();
	await expect(page.getByText("No microphone", { exact: true })).toHaveCount(0);
	await page.waitForTimeout(500);
	await glideClick(page.getByRole("button", { name: "Record", exact: true }), 700);
	await glide(page, mouse.x - 120, mouse.y - 150, 700);
	await page.waitForTimeout(3300);
	await glideClick(page.getByRole("button", { name: "Pause", exact: true }), 700);
	await page.waitForTimeout(1200);
	await glideClick(page.getByRole("button", { name: /Resume/ }).first(), 500);
	await page.waitForTimeout(1500);
	await glideClick(page.getByRole("button", { name: "Stop and edit", exact: true }), 600);
	await page.waitForTimeout(900);
	const width = 1120;
	const height = 470;
	await film.stop({
		x: Math.round(bar.x + bar.width / 2 - width / 2),
		y: Math.round(bar.y + bar.height + 26 - height),
		width,
		height,
	});
});
