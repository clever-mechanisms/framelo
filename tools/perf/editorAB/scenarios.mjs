// node scenarios.mjs <playback|seek|drag|settings|idle> [label]
import fs from "node:fs";
import path from "node:path";
import {
	APP_METRICS_EXPR,
	diffMetrics,
	editorClient,
	HERE,
	INCLUSIVE_PATTERNS,
	mainClient,
	PROBES_EXPR,
	printSummary,
	RC_READ_EXPR,
	RC_RESET_EXPR,
	sleep,
	startProfile,
	stopProfile,
	summarize,
	uptimeLoad,
	waitForLoad,
} from "./lib.mjs";

const scenario = process.argv[2];
const label = process.argv[3] ?? scenario;
const page = await editorClient();
const main = await mainClient();
await page.send("Runtime.enable");
const log = (...a) => console.log(...a);
const click = (sel) =>
	page.evaluate(
		`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`,
	);

async function prep() {
	// dismiss the recording-permissions dialog if it is open
	const dlg = await page.evaluate(
		`(() => { const d = document.querySelector('[role="dialog"]'); if (!d) return false; const b = d.querySelector('[aria-label="Close"]') || d.querySelector('button'); b?.click(); return true; })()`,
	);
	if (dlg) {
		log("dismissed dialog");
		await sleep(400);
	}
	log("probes:", await page.evaluate(PROBES_EXPR));
	await page.evaluate(
		`(() => { if (window.__rc) window.__rc.walk = true; return !!window.__rc; })()`,
	);
	await page.evaluate(`(() => {
		const el = document.querySelector('[data-testid="timeline-playhead"]');
		const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
		let f = el[key];
		while (f && !(f.memoizedProps && typeof f.memoizedProps.onSeek === 'function')) f = f.return;
		window.__seek = f.memoizedProps.onSeek;
		return typeof window.__seek;
	})()`);
	log("load:", uptimeLoad());
}

async function resetCounters() {
	await page.evaluate("window.__p.reset()");
	await page.evaluate(RC_RESET_EXPR);
}
async function readCounters() {
	return { p: await page.evaluate("window.__p.read()"), rc: await page.evaluate(RC_READ_EXPR) };
}
function report(name, seconds, counters, m0, m1) {
	const { p, rc } = counters;
	log(`\n--- ${name} (${seconds.toFixed(1)} s) ---`);
	log(
		`pixi frames drawn/s: ${(p.renderedFrames / seconds).toFixed(1)}  draw calls/frame: ${(p.draws / Math.max(1, p.renderedFrames)).toFixed(1)}  rAF/s (probe): ${(p.raf / seconds).toFixed(1)}  rAF requests/s: ${(p.rafRequests / seconds).toFixed(1)}  video frames presented/s (rVFC): ${(p.rvfc / seconds).toFixed(1)}  texUploads/s: ${(p.texUploads / seconds).toFixed(1)}`,
	);
	log(
		`video quality (decoded/dropped in window): ${JSON.stringify(p.videoQuality)}  video ${p.videoSize} rs=${p.videoReadyState} paused=${p.videoPaused}`,
	);
	log(
		`long tasks: ${p.longTaskCount} (${p.longTaskMs} ms total) ${JSON.stringify(p.longTasks.slice(0, 12))}`,
	);
	log(
		`canvas2d calls: ${p.c2d} in ${p.c2dFrames} frames; DOM mutations: ${p.mutations}; heap ${p.heapMB} MB`,
	);
	log(`timers fired: ${JSON.stringify(p.timers)}`);
	if (rc)
		log(
			`React commits: ${rc.commits} (${(rc.commits / seconds).toFixed(1)}/s), component renders: ${rc.fibersRendered}, hook walk cost ${rc.walkMs} ms\n  components: ${JSON.stringify(rc.components)}`,
		);
	if (m0 && m1) log(`process CPU%: ${JSON.stringify(diffMetrics(m0, m1, seconds))}`);
}

async function profiled(name, seconds, action) {
	await resetCounters();
	const m0 = await main.evaluate(APP_METRICS_EXPR);
	await startProfile(page, 250);
	await startProfile(main, 500);
	const t0 = performance.now();
	const actionResult = await action();
	const elapsed = (performance.now() - t0) / 1000;
	const prof = await stopProfile(page, path.join(HERE, `prof-${label}-${name}.cpuprofile`));
	const mprof = await stopProfile(main, path.join(HERE, `prof-${label}-${name}-main.cpuprofile`));
	const m1 = await main.evaluate(APP_METRICS_EXPR);
	const counters = await readCounters();
	report(name, elapsed, counters, m0, m1);
	printSummary(`renderer ${name}`, summarize(prof, { top: 40, inclusive: INCLUSIVE_PATTERNS }));
	const ms = summarize(mprof, { top: 8 });
	log(
		`main process: busy ${ms.busyMs} ms / ${ms.totalMs} ms`,
		JSON.stringify(ms.top.slice(0, 6)),
	);
	return { counters, actionResult, elapsed };
}

await prep();
await waitForLoad(12);

if (scenario === "playback") {
	await page.evaluate("window.__seek(0)");
	await sleep(500);
	await click('[aria-label="Play"]');
	await sleep(1500);
	await profiled("playback", 10, async () => {
		await sleep(10000);
		return null;
	});
	await click('[aria-label="Pause"]');
	await sleep(300);
}

if (scenario === "seek") {
	await click('[aria-label="Pause"]');
	await sleep(300);
	const r = await profiled("seek", 0, async () => {
		const results = [];
		for (let i = 0; i < 40; i++) {
			const t = ((i * 7919) % 599) / 10;
			const one = await page.evaluate(`(async () => {
				const p = window.__p; const t0 = performance.now(); p.seeks.length = 0; const c0 = window.__rc?.commits ?? 0; const d0 = p.renderedFrames;
				window.__seek(${t});
				await new Promise((r) => { const chk = () => { const s = p.seeks[0]; if ((s && s.seeked && s.drawn) || performance.now() - t0 > 1500) r(); else setTimeout(chk, 2); }; chk(); });
				const s = p.seeks[0] || {};
				return { t: ${t}, seeking: s.seeking ? +(s.seeking - t0).toFixed(1) : null, seeked: s.seeked ? +(s.seeked - t0).toFixed(1) : null, presented: s.presented ? +(s.presented - t0).toFixed(1) : null, drawn: s.drawn ? +(s.drawn - t0).toFixed(1) : null, commits: (window.__rc?.commits ?? 0) - c0, frames: p.renderedFrames - d0 };
			})()`);
			results.push(one);
			await sleep(150);
		}
		return results;
	});
	const rs = r.actionResult;
	const med = (arr) => {
		const a = arr.filter((x) => x != null).sort((x, y) => x - y);
		return a.length ? a[Math.floor(a.length / 2)] : null;
	};
	const p90 = (arr) => {
		const a = arr.filter((x) => x != null).sort((x, y) => x - y);
		return a.length ? a[Math.floor(a.length * 0.9)] : null;
	};
	log(
		`\nSEEK latency ms (n=${rs.length}): seeking med ${med(rs.map((x) => x.seeking))}, seeked med ${med(rs.map((x) => x.seeked))} p90 ${p90(rs.map((x) => x.seeked))}, frame presented med ${med(rs.map((x) => x.presented))} p90 ${p90(rs.map((x) => x.presented))}, pixi drawn med ${med(rs.map((x) => x.drawn))} p90 ${p90(rs.map((x) => x.drawn))}; commits/seek med ${med(rs.map((x) => x.commits))}, frames drawn/seek med ${med(rs.map((x) => x.frames))}`,
	);
	log("first 8:", JSON.stringify(rs.slice(0, 8)));
	fs.writeFileSync(path.join(HERE, `seek-${label}.json`), JSON.stringify(rs, null, 1));
}

if (scenario === "drag") {
	await click('[aria-label="Pause"]');
	await page.evaluate("window.__seek(20)");
	await sleep(400);
	let items = await page.evaluate(
		`[...document.querySelectorAll('[data-timeline-item]')].map((e) => { const r = e.getBoundingClientRect(); return { label: e.getAttribute('aria-label'), x: r.left, y: r.top, w: r.width, h: r.height }; })`,
	);
	if (!items.some((i) => /zoom/i.test(i.label))) {
		await click('[aria-label="Add Zoom (Z)"]');
		await sleep(600);
		items = await page.evaluate(
			`[...document.querySelectorAll('[data-timeline-item]')].map((e) => { const r = e.getBoundingClientRect(); return { label: e.getAttribute('aria-label'), x: r.left, y: r.top, w: r.width, h: r.height }; })`,
		);
	}
	log("items:", JSON.stringify(items));
	const zoom = items.find((i) => /zoom/i.test(i.label)) ?? items[0];
	const cx = zoom.x + zoom.w / 2;
	const cy = zoom.y + zoom.h / 2;
	await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: cx, y: cy });
	await sleep(100);
	await profiled("drag-move", 2, async () => {
		await page.send("Input.dispatchMouseEvent", {
			type: "mousePressed",
			x: cx,
			y: cy,
			button: "left",
			clickCount: 1,
		});
		await sleep(50);
		for (let i = 1; i <= 60; i++) {
			await page.send("Input.dispatchMouseEvent", {
				type: "mouseMoved",
				x: cx + i * 4,
				y: cy,
				button: "left",
			});
			await sleep(33);
		}
		await page.send("Input.dispatchMouseEvent", {
			type: "mouseReleased",
			x: cx + 240,
			y: cy,
			button: "left",
			clickCount: 1,
		});
		await sleep(200);
		return null;
	});
	// resize from the right edge
	const items2 = await page.evaluate(
		`[...document.querySelectorAll('[data-timeline-item]')].map((e) => { const r = e.getBoundingClientRect(); return { label: e.getAttribute('aria-label'), x: r.left, y: r.top, w: r.width, h: r.height }; })`,
	);
	const z2 = items2.find((i) => /zoom/i.test(i.label)) ?? items2[0];
	const ex = z2.x + z2.w - 3;
	const ey = z2.y + z2.h / 2;
	await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: ex, y: ey });
	await sleep(100);
	await profiled("drag-resize", 2, async () => {
		await page.send("Input.dispatchMouseEvent", {
			type: "mousePressed",
			x: ex,
			y: ey,
			button: "left",
			clickCount: 1,
		});
		await sleep(50);
		for (let i = 1; i <= 60; i++) {
			await page.send("Input.dispatchMouseEvent", {
				type: "mouseMoved",
				x: ex + i * 4,
				y: ey,
				button: "left",
			});
			await sleep(33);
		}
		await page.send("Input.dispatchMouseEvent", {
			type: "mouseReleased",
			x: ex + 240,
			y: ey,
			button: "left",
			clickCount: 1,
		});
		await sleep(200);
		return null;
	});
	log(
		"items after:",
		JSON.stringify(
			await page.evaluate(
				`[...document.querySelectorAll('[data-timeline-item]')].map((e) => e.getAttribute('aria-label'))`,
			),
		),
	);
}

if (scenario === "settings") {
	await click('[aria-label="Pause"]');
	await sleep(300);
	const keyStep = async (groupLabel, steps) => {
		const ok = await page.evaluate(
			`(() => { const g = document.querySelector('[aria-label=${JSON.stringify(groupLabel)}]'); const inp = g?.querySelector('input'); if (!inp) return false; inp.focus(); return [inp.value, inp.step, inp.min, inp.max]; })()`,
		);
		if (!ok) {
			log(`slider ${groupLabel} not found`);
			return [];
		}
		const out = [];
		for (let i = 0; i < steps; i++) {
			const before = await page.evaluate(
				`(() => ({ t: performance.now(), d: window.__p.renderedFrames, c: window.__rc?.commits ?? 0, lt: window.__p.longTasks.length }))()`,
			);
			await page.send("Input.dispatchKeyEvent", {
				type: "keyDown",
				key: "ArrowRight",
				code: "ArrowRight",
				windowsVirtualKeyCode: 39,
			});
			await page.send("Input.dispatchKeyEvent", {
				type: "keyUp",
				key: "ArrowRight",
				code: "ArrowRight",
				windowsVirtualKeyCode: 39,
			});
			const after = await page.evaluate(
				`(async () => { const p = window.__p; const t0 = ${before.t}; await new Promise((r) => { const chk = () => { if (p.renderedFrames > ${before.d} || performance.now() - t0 > 1500) r(); else setTimeout(chk, 2); }; chk(); }); return { drawAfter: p.lastDrawTime > t0 ? +(p.lastDrawTime - t0).toFixed(1) : null, frames: p.renderedFrames - ${before.d}, commits: (window.__rc?.commits ?? 0) - ${before.c}, newLongTasks: p.longTasks.slice(${before.lt}) }; })()`,
			);
			out.push(after);
			await sleep(300);
		}
		return out;
	};
	const clickMeasure = async (sel) => {
		const before = await page.evaluate(
			`(() => ({ t: performance.now(), d: window.__p.renderedFrames, c: window.__rc?.commits ?? 0, lt: window.__p.longTasks.length }))()`,
		);
		const ok = await click(sel);
		if (!ok) {
			log(`not found: ${sel}`);
			return null;
		}
		const after = await page.evaluate(
			`(async () => { const p = window.__p; const t0 = ${before.t}; await new Promise((r) => { const chk = () => { if (p.renderedFrames > ${before.d} + 1 || performance.now() - t0 > 2000) r(); else setTimeout(chk, 2); }; chk(); }); await new Promise((r) => setTimeout(r, 400)); return { firstDrawAfter: p.drawTimes.find((x) => x > t0) != null ? +(p.drawTimes.find((x) => x > t0) - t0).toFixed(1) : null, frames: p.renderedFrames - ${before.d}, commits: (window.__rc?.commits ?? 0) - ${before.c}, newLongTasks: p.longTasks.slice(${before.lt}) }; })()`,
		);
		return after;
	};
	await page.send("Input.dispatchKeyEvent", {
		type: "keyDown",
		key: "Escape",
		code: "Escape",
		windowsVirtualKeyCode: 27,
	});
	await page.send("Input.dispatchKeyEvent", {
		type: "keyUp",
		key: "Escape",
		code: "Escape",
		windowsVirtualKeyCode: 27,
	});
	await click('[aria-label="Scene"]');
	await sleep(600);
	log(
		"scene sliders:",
		JSON.stringify(
			await page.evaluate(
				`[...document.querySelectorAll('[aria-label]')].filter((e) => e.querySelector('input[type="range"]')).map((e) => e.getAttribute('aria-label'))`,
			),
		),
	);
	const r = await profiled("settings", 0, async () => {
		const out = {};
		out.padding = await keyStep("Padding", 5);
		await sleep(300);
		out.radius = await keyStep("Radius", 5);
		await sleep(300);
		out.shadow = await keyStep("Shadow", 3);
		await sleep(300);
		out.bgGlass4 = await clickMeasure('[aria-label="Glassmorphism 4"]');
		out.bgEnergy19 = await clickMeasure('[aria-label="Energy 19"]');
		out.bgCityscape = await clickMeasure('[aria-label="Cityscape"]');
		await sleep(300);
		out.cursorTab = await clickMeasure('[aria-label="Cursor"]');
		await sleep(400);
		const cursorSliders = await page.evaluate(
			`[...document.querySelectorAll('[role="group"][aria-label], [aria-label]')].filter((e) => e.querySelector('input[type="range"]')).map((e) => e.getAttribute('aria-label'))`,
		);
		log("cursor tab sliders:", JSON.stringify(cursorSliders));
		const sizeLabel = cursorSliders.find((l) => /size/i.test(l)) ?? cursorSliders[0];
		if (sizeLabel) out[`cursor:${sizeLabel}`] = await keyStep(sizeLabel, 5);
		await sleep(300);
		out.sceneTab = await clickMeasure('[aria-label="Scene"]');
		return out;
	});
	for (const [k, v] of Object.entries(r.actionResult)) log(`setting ${k}: ${JSON.stringify(v)}`);
	fs.writeFileSync(
		path.join(HERE, `settings-${label}.json`),
		JSON.stringify(r.actionResult, null, 1),
	);
}

if (scenario === "idle") {
	await click('[aria-label="Pause"]');
	await sleep(2500);
	await page.evaluate("window.__p.stopRaf = true");
	await sleep(200);
	await profiled("idle", 15, async () => {
		await sleep(15000);
		return null;
	});
	const drawTimes = await page.evaluate("window.__p.drawTimes");
	log(
		"idle draw timestamps (ms since probe reset):",
		JSON.stringify(drawTimes.slice(0, 40)),
		"count",
		drawTimes.length,
	);
	await page.evaluate("window.__p.stopRaf = false; window.__p.startRaf()");
}

page.close();
main.close();
process.exit(0);
