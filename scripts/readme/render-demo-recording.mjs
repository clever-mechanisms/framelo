// Renders scripts/readme/demo-screen.html into the "recording" the README animations edit:
// <out>/demo.mp4 (30 fps, no cursor drawn), plus the cursor and keystroke telemetry
// Framelo would have saved next to it. Usage: node scripts/readme/render-demo-recording.mjs <out>
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { requireInstalledTool } from "../tool-paths.mjs";

const FPS = 30;
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(process.argv[2] ?? "node_modules/.cache/framelo-readme");
fs.mkdirSync(out, { recursive: true });
const ffmpegPath = requireInstalledTool("ffmpeg");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(pathToFileURL(path.join(here, "demo-screen.html")).href);
const demo = await page.evaluate(() => ({
	width: window.DEMO.width,
	height: window.DEMO.height,
	durationMs: window.DEMO.durationMs,
	samples: window.DEMO.cursorSamples(),
	events: window.DEMO.keystrokes(),
}));

const ffmpeg = spawn(
	ffmpegPath,
	[
		"-loglevel",
		"error",
		"-y",
		"-f",
		"image2pipe",
		"-framerate",
		String(FPS),
		"-i",
		"-",
		"-c:v",
		"libx264",
		"-preset",
		"slow",
		"-crf",
		"16",
		"-pix_fmt",
		"yuv420p",
		"-movflags",
		"+faststart",
		path.join(out, "demo.mp4"),
	],
	{ stdio: ["pipe", "inherit", "inherit"] },
);
const encoded = new Promise((resolve, reject) =>
	ffmpeg.on("exit", (code) =>
		code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)),
	),
);

const frames = Math.round((demo.durationMs / 1000) * FPS);
for (let frame = 0; frame < frames; frame++) {
	await page.evaluate((t) => window.DEMO.renderAt(t), (frame * 1000) / FPS);
	const png = await page.screenshot({ type: "png" });
	if (!ffmpeg.stdin.write(png))
		await new Promise((resolve) => ffmpeg.stdin.once("drain", resolve));
}
ffmpeg.stdin.end();
await encoded;
await browser.close();

fs.writeFileSync(path.join(out, "demo.cursor.json"), JSON.stringify(demo.samples));
fs.writeFileSync(path.join(out, "demo.keystrokes.json"), JSON.stringify(demo.events));
console.log(`${frames} frames → ${path.join(out, "demo.mp4")}`);
