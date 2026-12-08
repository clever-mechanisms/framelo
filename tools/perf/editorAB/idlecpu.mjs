// Unprofiled idle CPU: per-process CPU% over N seconds from the main process, plus ps sampling of GPU/WindowServer.
import { execFileSync } from "node:child_process";
import { APP_METRICS_EXPR, diffMetrics, editorClient, mainClient, sleep } from "./lib.mjs";

const seconds = Number(process.argv[2] ?? 15);
const mode = process.argv[3] ?? "idle"; // idle | playing
const page = await editorClient();
const main = await mainClient();
const click = (sel) =>
	page.evaluate(
		`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`,
	);
await page.evaluate(
	`(() => { const d = document.querySelector('[role="dialog"]'); d?.querySelector('[aria-label="Close"]')?.click(); return true; })()`,
);
if (mode === "playing") {
	await page.evaluate("window.__seek && window.__seek(0)").catch(() => undefined);
	await click('[aria-label="Play"]');
} else {
	await click('[aria-label="Pause"]');
}
await sleep(2000);
const ps = () => {
	const out = execFileSync("ps", ["-axo", "pid=,time=,comm="], { encoding: "utf8" });
	const m = {};
	for (const line of out.split("\n")) {
		const mm = line.trim().match(/^(\d+)\s+(\S+)\s+(.*)$/);
		if (!mm) continue;
		const name = mm[3].split("/").pop();
		if (
			!/WindowServer|VTDecoderXPCService|VTEncoderXPCService|mediaplaybackd|coreaudiod/.test(
				name,
			)
		)
			continue;
		const secs = mm[2].split(/[:.]/).map(Number);
		const s =
			secs.length === 3
				? secs[0] * 60 + secs[1] + secs[2] / 100
				: secs[0] * 3600 + secs[1] * 60 + secs[2] + secs[3] / 100;
		m[name] = (m[name] ?? 0) + s;
	}
	return m;
};
const q = `(() => { const v = [...document.querySelectorAll('video')].find((x) => x.currentSrc); const qq = v.getVideoPlaybackQuality(); return [qq.totalVideoFrames, qq.droppedVideoFrames]; })()`;
const q0 = await page.evaluate(q);
const m0 = await main.evaluate(APP_METRICS_EXPR);
const p0 = ps();
const t0 = performance.now();
await sleep(seconds * 1000);
const m1 = await main.evaluate(APP_METRICS_EXPR);
const p1 = ps();
const span = (performance.now() - t0) / 1000;
const q1 = await page.evaluate(q);
console.log("video frames decoded/dropped in window:", q1[0] - q0[0], q1[1] - q0[1]);
const sys = {};
for (const k of Object.keys(p1)) sys[k] = +(((p1[k] - (p0[k] ?? 0)) * 100) / span).toFixed(1);
console.log(
	`${mode} ${span.toFixed(1)}s app CPU%:`,
	JSON.stringify(diffMetrics(m0, m1, span)),
	"system:",
	JSON.stringify(sys),
);
if (mode === "playing") await click('[aria-label="Pause"]');
page.close();
main.close();
process.exit(0);
