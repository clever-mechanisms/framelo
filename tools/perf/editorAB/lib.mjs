// Shared CDP helpers for the editor-interaction profiling pass.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const HERE = path.dirname(new URL(import.meta.url).pathname);
export const RDP_PORT = Number(process.env.RDP_PORT ?? 9333);
export const INSPECT_PORT = Number(process.env.INSPECT_PORT ?? 9229);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function targets(port = RDP_PORT) {
	const res = await fetch(`http://127.0.0.1:${port}/json/list`);
	return res.json();
}

export async function waitForTarget(pred, timeoutMs = 60000, port = RDP_PORT) {
	const t0 = Date.now();
	while (Date.now() - t0 < timeoutMs) {
		try {
			const t = (await targets(port)).find(pred);
			if (t) return t;
		} catch {
			// The debugging port isn't up yet; retry.
		}
		await sleep(20);
	}
	throw new Error("target timeout");
}

export async function connect(target) {
	const ws = new WebSocket(target.webSocketDebuggerUrl);
	await new Promise((r, j) => {
		ws.onopen = r;
		ws.onerror = j;
	});
	let id = 0;
	const pending = new Map();
	const listeners = [];
	ws.onmessage = (e) => {
		const msg = JSON.parse(e.data);
		if (msg.id && pending.has(msg.id)) {
			const { resolve, reject } = pending.get(msg.id);
			pending.delete(msg.id);
			msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
		} else if (msg.method) {
			for (const l of listeners) l(msg);
		}
	};
	const send = (method, params = {}) =>
		new Promise((resolve, reject) => {
			const mid = ++id;
			pending.set(mid, { resolve, reject });
			ws.send(JSON.stringify({ id: mid, method, params }));
		});
	const evaluate = async (expression, awaitPromise = true) => {
		const r = await send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true });
		if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 800));
		return r.result.value;
	};
	return { ws, send, evaluate, on: (fn) => listeners.push(fn), close: () => ws.close(), target };
}

export async function mainClient(port = INSPECT_PORT) {
	let t = null;
	while (!t) {
		t = await fetch(`http://127.0.0.1:${port}/json/list`)
			.then((r) => r.json())
			.then((l) => l[0])
			.catch(() => null);
		if (!t) await sleep(20);
	}
	return connect(t);
}

export async function editorClient(port = RDP_PORT) {
	const t = await waitForTarget(
		(t) => t.type === "page" && t.url.includes("windowType=editor"),
		60000,
		port,
	);
	return connect(t);
}

/** Per-process CPU seconds + working set from the main process. */
export const APP_METRICS_EXPR = `(() => { const { app } = process.mainModule.require('electron'); return app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, name: m.name ?? '', cpu: m.cpu.cumulativeCPUUsage ?? 0, mb: Math.round(m.memory.workingSetSize / 1024) })); })()`;

export function diffMetrics(m0, m1, seconds) {
	const out = [];
	for (const m of m1) {
		const b = m0.find((x) => x.pid === m.pid);
		if (!b) continue;
		out.push({
			type: m.type + (m.name ? `:${m.name}` : ""),
			pid: m.pid,
			cpuPct: +(((m.cpu - b.cpu) * 100) / seconds).toFixed(1),
			mb: m.mb,
			dMb: m.mb - b.mb,
		});
	}
	return out.filter((x) => x.cpuPct > 0.05 || /GPU|Tab|Browser/.test(x.type));
}

/** Installs counters in the editor page. Idempotent. */
export const PROBES_EXPR = `(() => {
	if (window.__p) { window.__p.reset(); return 'already'; }
	const p = window.__p = {
		longTasks: [], raf: 0, rafRequests: 0, rvfc: 0, draws: 0, renderedFrames: 0, lastDrawFrame: -1, drawTimes: [],
		texUploads: 0, c2d: 0, c2dFrames: 0, lastC2dFrame: -1, seeks: [], timers: new Map(), mutations: 0, commits: 0, commitComponents: new Map(),
		t0: performance.now(),
		reset() {
			this.longTasks = []; this.raf = 0; this.rafRequests = 0; this.rvfc = 0; this.draws = 0; this.renderedFrames = 0; this.drawTimes = [];
			this.texUploads = 0; this.c2d = 0; this.c2dFrames = 0; this.seeks = []; this.timers = new Map(); this.mutations = 0; this.commits = 0; this.commitComponents = new Map();
			this.t0 = performance.now();
			const v = this.video; if (v && v.getVideoPlaybackQuality) { const q = v.getVideoPlaybackQuality(); this.q0 = { total: q.totalVideoFrames, dropped: q.droppedVideoFrames }; }
		},
		read() {
			const v = this.video; let q = null;
			if (v && v.getVideoPlaybackQuality) { const qq = v.getVideoPlaybackQuality(); q = { total: qq.totalVideoFrames - (this.q0?.total ?? 0), dropped: qq.droppedVideoFrames - (this.q0?.dropped ?? 0) }; }
			const timers = [...this.timers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
			const comps = [...this.commitComponents.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25);
			return { elapsedMs: Math.round(performance.now() - this.t0), longTasks: this.longTasks, longTaskCount: this.longTasks.length, longTaskMs: Math.round(this.longTasks.reduce((s, x) => s + x[1], 0)),
				raf: this.raf, rafRequests: this.rafRequests, rvfc: this.rvfc, draws: this.draws, renderedFrames: this.renderedFrames, texUploads: this.texUploads, c2d: this.c2d, c2dFrames: this.c2dFrames,
				videoQuality: q, timers, mutations: this.mutations, commits: this.commits, commitComponents: comps, heapMB: Math.round(performance.memory.usedJSHeapSize / 1048576),
				videoReadyState: v?.readyState, videoPaused: v?.paused, videoTime: v?.currentTime, videoSize: v ? v.videoWidth + 'x' + v.videoHeight : null };
		},
	};
	try { new PerformanceObserver((list) => { for (const e of list.getEntries()) p.longTasks.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: false }); } catch (e) { p.ltErr = String(e); }
	const origRaf = window.requestAnimationFrame.bind(window);
	window.requestAnimationFrame = (cb) => { p.rafRequests++; return origRaf(cb); };
	p.startRaf = () => { if (p.rafRunning) return; p.rafRunning = true; (function loop() { if (p.stopRaf) { p.rafRunning = false; return; } p.raf++; origRaf(loop); })(); }; p.startRaf();
	const v = [...document.querySelectorAll('video')].find((x) => x.currentSrc || x.src);
	p.video = v;
	if (v) {
		v.addEventListener('seeking', () => p.seeks.push({ seeking: performance.now() }));
		v.addEventListener('seeked', () => { const s = p.seeks.at(-1); if (s && !s.seeked) s.seeked = performance.now(); });
		if (v.requestVideoFrameCallback) (function rv(now, meta) { p.rvfc++; p.lastRvfc = performance.now(); p.lastPresented = meta.presentedFrames; const s = p.seeks.at(-1); if (s && s.seeked && !s.presented) s.presented = p.lastRvfc; v.requestVideoFrameCallback(rv); })(0, { presentedFrames: 0 });
	}
	const proto = WebGL2RenderingContext.prototype;
	for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
		const orig = proto[name];
		proto[name] = function (...a) { p.draws++; const nowT = performance.now(); if (p.lastDrawFrame !== p.raf || nowT - (p.lastDrawTime ?? 0) > 2) { p.lastDrawFrame = p.raf; p.renderedFrames++; p.lastDrawTime = nowT; if (p.drawTimes.length < 5000) p.drawTimes.push(Math.round(p.lastDrawTime)); const s = p.seeks.at(-1); if (s && s.seeking && !s.drawn) s.drawn = p.lastDrawTime; } return orig.apply(this, a); };
	}
	for (const name of ['texImage2D', 'texSubImage2D']) { const orig = proto[name]; proto[name] = function (...a) { if (a.length >= 6 && a[a.length - 1] && (a[a.length - 1] instanceof HTMLVideoElement || a[a.length - 1] instanceof HTMLCanvasElement || a[a.length - 1] instanceof ImageBitmap || a[a.length - 1] instanceof VideoFrame)) p.texUploads++; return orig.apply(this, a); }; }
	const c2 = CanvasRenderingContext2D.prototype;
	for (const name of ['clearRect', 'fillRect', 'drawImage', 'fill', 'stroke', 'putImageData', 'fillText']) { const orig = c2[name]; c2[name] = function (...a) { p.c2d++; if (p.lastC2dFrame !== p.raf) { p.lastC2dFrame = p.raf; p.c2dFrames++; } return orig.apply(this, a); }; }
	const wrapTimer = (name) => { const orig = window[name].bind(window); window[name] = (cb, ms, ...rest) => { const site = (new Error().stack || '').split('\\n')[2]?.trim().slice(0, 120) || '?'; const key = name + ' ' + (ms ?? 0) + 'ms @ ' + site; const wrapped = typeof cb === 'function' ? (...a) => { p.timers.set(key, (p.timers.get(key) ?? 0) + 1); return cb(...a); } : cb; return orig(wrapped, ms, ...rest); }; };
	wrapTimer('setTimeout'); wrapTimer('setInterval');
	new MutationObserver((muts) => { p.mutations += muts.length; }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
	p.reset();
	return 'installed';
})()`;

/** React DevTools-style hook; must run before React loads (addScriptToEvaluateOnNewDocument). */
export const REACT_HOOK_SCRIPT = `(() => {
	const stats = window.__rc = { commits: 0, components: new Map(), fibersRendered: 0, walkMs: 0, lastCommitAt: 0, commitTimes: [] };
	function name(f) { const t = f.type; if (typeof t === 'function') return t.displayName || t.name || 'anon'; if (typeof t === 'string') return null; if (t && typeof t === 'object') { if (t.$$typeof && t.render) return (t.render.displayName || t.render.name || 'fwdRef'); if (t.type) return name({ type: t.type }); } return null; }
	stats.stateChanges = new Map(); stats.commitLog = [];
	function walk(fiber) {
		let n = 0;
		const changed = [];
		const stack = [fiber];
		while (stack.length) {
			const f = stack.pop();
			const alt = f.alternate;
			const rendered = !alt || alt.memoizedProps !== f.memoizedProps || alt.memoizedState !== f.memoizedState || alt.child !== f.child;
			const renderedStrict = !alt || alt.memoizedProps !== f.memoizedProps || alt.memoizedState !== f.memoizedState;
			if (rendered) { const nm = name(f); if (nm) { n++; stats.components.set(nm, (stats.components.get(nm) ?? 0) + 1); } }
			if (renderedStrict) { const nm = name(f); if (nm) { stats.strictRendered = (stats.strictRendered ?? 0) + 1; if (!stats.componentsStrict) stats.componentsStrict = new Map(); stats.componentsStrict.set(nm, (stats.componentsStrict.get(nm) ?? 0) + 1); } }
			if (alt && typeof f.type === 'function' && alt.memoizedState !== f.memoizedState) {
				let h = f.memoizedState, a = alt.memoizedState, i = 0;
				while (h && a && i < 200) { if (h.queue && h.memoizedState !== a.memoizedState) { const k = (name(f) || 'anon') + '#' + i; changed.push(k); stats.stateChanges.set(k, (stats.stateChanges.get(k) ?? 0) + 1); } h = h.next; a = a.next; i++; }
			}
			if (f.child) stack.push(f.child);
			if (f.sibling) stack.push(f.sibling);
		}
		if (stats.commitLog.length < 400) stats.commitLog.push([Math.round(performance.now()), changed]);
		return n;
	}
	window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
		supportsFiber: true, renderers: new Map(), inject() { return 1; }, checkDCE() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
		onCommitFiberRoot(id, root) {
			stats.commits++;
			const t = performance.now();
			stats.lastCommitAt = t;
			if (stats.commitTimes.length < 20000) stats.commitTimes.push(Math.round(t));
			if (stats.walk) { stats.fibersRendered += walk(root.current); stats.walkMs += performance.now() - t; }
		},
	};
})()`;

export const RC_READ_EXPR = `(() => { const s = window.__rc; if (!s) return null; const comps = [...s.components.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30); return { commits: s.commits, fibersRendered: s.fibersRendered, walkMs: Math.round(s.walkMs), components: comps, commitTimes: s.commitTimes.slice(-200) }; })()`;
export const RC_RESET_EXPR = `(() => { const s = window.__rc; if (!s) return null; s.commits = 0; s.components = new Map(); s.componentsStrict = new Map(); s.strictRendered = 0; s.fibersRendered = 0; s.walkMs = 0; s.commitTimes = []; s.stateChanges = new Map(); s.commitLog = []; return true; })()`;
export const RC_STATE_EXPR = `(() => { const s = window.__rc; return { stateChanges: [...s.stateChanges.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30), commitLog: s.commitLog.slice(0, 60) }; })()`;

export async function startProfile(client, intervalUs = 250) {
	await client.send("Profiler.enable");
	await client.send("Profiler.setSamplingInterval", { interval: intervalUs });
	await client.send("Profiler.start");
}

export async function stopProfile(client, savePath) {
	const { profile } = await client.send("Profiler.stop");
	if (savePath) fs.writeFileSync(savePath, JSON.stringify(profile));
	return profile;
}

/** Self-time top list + inclusive time for named patterns. */
export function summarize(profile, { top = 30, inclusive = [] } = {}) {
	const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
	const parent = new Map();
	for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
	const self = new Map();
	const incl = new Map(inclusive.map((p) => [p.source, 0]));
	let busy = 0;
	let gc = 0;
	let total = 0;
	const keyOf = (n) => {
		const f = n.callFrame;
		return `${f.functionName || "(anon)"} ${f.url.split("/").slice(-1)[0].split("?")[0]}:${f.lineNumber + 1}`;
	};
	profile.samples.forEach((sid, i) => {
		const dt = profile.timeDeltas[i] ?? 0;
		total += dt;
		const n = nodes.get(sid);
		const k = keyOf(n);
		self.set(k, (self.get(k) ?? 0) + dt);
		if (/^\(garbage/.test(k)) gc += dt;
		if (!/^\((idle|program)\)/.test(k)) busy += dt;
		if (inclusive.length) {
			const hit = new Set();
			let cur = n;
			while (cur) {
				const fn = cur.callFrame.functionName || "";
				for (const p of inclusive) if (!hit.has(p.source) && p.test(fn)) hit.add(p.source);
				const pid = parent.get(cur.id);
				cur = pid ? nodes.get(pid) : null;
			}
			for (const h of hit) incl.set(h, incl.get(h) + dt);
		}
	});
	const topList = [...self.entries()]
		.sort((a, b) => b[1] - a[1])
		.slice(0, top)
		.map(([k, v]) => [+(v / 1000).toFixed(1), k]);
	const inclusiveMs = Object.fromEntries(
		[...incl.entries()].map(([k, v]) => [k, +(v / 1000).toFixed(1)]),
	);
	return {
		totalMs: Math.round(total / 1000),
		busyMs: Math.round(busy / 1000),
		gcMs: Math.round(gc / 1000),
		top: topList,
		inclusiveMs,
	};
}

export function printSummary(label, s) {
	console.log(
		`\n=== ${label}: wall ${s.totalMs} ms, JS busy ${s.busyMs} ms (${((s.busyMs / s.totalMs) * 100).toFixed(1)}%), GC ${s.gcMs} ms`,
	);
	if (Object.keys(s.inclusiveMs).length)
		console.log("  inclusive:", JSON.stringify(s.inclusiveMs));
	for (const [ms, k] of s.top) console.log(`  ${String(ms).padStart(8)} ms  ${k}`);
}

export function uptimeLoad() {
	const out = execFileSync("uptime", { encoding: "utf8" });
	return Number(out.match(/averages?: ([\d.]+)/)?.[1] ?? 0);
}

export async function waitForLoad(max = 12) {
	for (let i = 0; i < 60; i++) {
		const l = uptimeLoad();
		if (l <= max) return l;
		console.log(`load ${l} > ${max}, waiting`);
		await sleep(10000);
	}
	return uptimeLoad();
}

export const INCLUSIVE_PATTERNS = [
	{
		source: "react-render+commit",
		test: (fn) =>
			/^(performWorkOnRoot|performSyncWorkOnRoot|performConcurrentWorkOnRoot|performWorkUntilDeadline|renderRootSync|renderRootConcurrent|commitRoot|commitRootImpl|flushSyncWorkAcrossRoots_impl|flushSync|flushPassiveEffects)$/.test(
				fn,
			),
	},
	{ source: "react-commit", test: (fn) => /^(commitRoot|commitRootImpl)$/.test(fn) },
	{
		source: "react-passive-effects",
		test: (fn) => /^(flushPassiveEffects|flushPendingEffects)$/.test(fn),
	},
	{ source: "pixi-ticker-update", test: (fn) => /^(update|_tick)$/.test(fn) },
	{ source: "pixi-render", test: (fn) => /^(render|_render)$/.test(fn) },
	{ source: "preview-ticker-fn", test: (fn) => fn === "ticker" },
	{ source: "cursorOverlay.update", test: (fn) => /^update$/.test(fn) },
	{ source: "applyTransform", test: (fn) => fn === "applyTransform" },
	{ source: "layoutVideoContent", test: (fn) => /layoutVideoContent/.test(fn) },
	{ source: "seek", test: (fn) => /seek/i.test(fn) },
	{ source: "SettingsPanel", test: (fn) => fn === "SettingsPanel" },
	{ source: "TimelineCanvas*", test: (fn) => /^TimelineCanvas/.test(fn) },
	{ source: "VideoPlayback", test: (fn) => fn === "VideoPlayback" },
	{ source: "VideoEditor", test: (fn) => fn === "VideoEditor" },
	{ source: "EditorShell", test: (fn) => fn === "EditorShell" },
	{ source: "Item", test: (fn) => fn === "Item" },
	{ source: "AudioWaveform", test: (fn) => fn === "AudioWaveform" },
	{ source: "ClipFilmstrip", test: (fn) => fn === "ClipFilmstrip" },
	{ source: "PlaybackCursor", test: (fn) => fn === "PlaybackCursor" },
	{ source: "resolveSceneZoomTarget", test: (fn) => fn === "resolveSceneZoomTarget" },
	{ source: "computeZoomTransform", test: (fn) => fn === "computeZoomTransform" },
];
