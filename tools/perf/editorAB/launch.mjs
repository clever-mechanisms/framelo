// node launch.mjs <appRoot> [--hook]  -> launches dev electron on the built dist with the editor open on native_60s.mp4
// Invisible by default (FRAMELO_E2E=1: accessory app, no Dock icon, no focus, opacity-0 windows); FRAMELO_E2E=0 shows it.
// --hook: attaches to the editor target as soon as it appears and injects the React commit hook before React loads
// (Target.setAutoAttach + waitForDebuggerOnStart on the browser endpoint).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
	connect,
	HERE,
	INSPECT_PORT,
	mainClient,
	RDP_PORT,
	REACT_HOOK_SCRIPT,
	sleep,
} from "./lib.mjs";

const REPO_ROOT = path.resolve(HERE, "../../..");
const appRoot = process.argv[2] ?? REPO_ROOT;
const useHook = process.argv.includes("--hook");
const input = process.env.INPUT ?? path.join(REPO_ROOT, "tools/perf/inputs/synth_60s_3440.mp4");
const userData = path.join(HERE, "userdata");
fs.mkdirSync(userData, { recursive: true });
const out = fs.openSync(path.join(HERE, "app.log"), "w");
const packaged = appRoot.endsWith(".app");
const bin = packaged
	? path.join(appRoot, "Contents/MacOS/Framelo")
	: path.join(appRoot, "node_modules/.bin/electron");
const t0 = performance.now();
const proc = spawn(
	bin,
	[
		`--mute-audio`,
		`--remote-debugging-port=${RDP_PORT}`,
		`--inspect=${INSPECT_PORT}`,
		`--user-data-dir=${userData}`,
		...(packaged ? [] : [appRoot]),
	],
	{
		env: {
			...process.env,
			FRAMELO_E2E: process.env.FRAMELO_E2E ?? "1",
			FRAMELO_DEV_OPEN_RECORDING_INPUT: input,
			ELECTRON_ENABLE_LOGGING: process.env.ELECTRON_ENABLE_LOGGING ?? "",
		},
		stdio: ["ignore", out, out],
		detached: true,
	},
);
proc.unref();
fs.writeFileSync(path.join(HERE, "app.pid"), String(proc.pid));
console.log("pid", proc.pid, "appRoot", appRoot);

if (useHook) {
	// Browser-level target: auto-attach to new pages paused at start, inject hook, resume.
	let version = null;
	while (!version) {
		version = await fetch(`http://127.0.0.1:${RDP_PORT}/json/version`)
			.then((r) => r.json())
			.catch(() => null);
		if (!version) await sleep(20);
	}
	const browser = await connect({ webSocketDebuggerUrl: version.webSocketDebuggerUrl });
	const sessions = new Map();
	browser.on(async (msg) => {
		if (msg.method === "Target.attachedToTarget") {
			const { sessionId, targetInfo } = msg.params;
			const sendS = (method, params = {}) =>
				browser.send(method, params).catch(() => undefined);
			// Session-scoped commands need sessionId; use raw ws
			const raw = (method, params = {}) =>
				new Promise((resolve) => {
					const id = Math.floor(Math.random() * 1e9);
					const handler = (m) => {
						if (m.id === id) resolve(m.result);
					};
					browser.on(handler);
					browser.ws.send(JSON.stringify({ id, sessionId, method, params }));
				});
			if (targetInfo.type === "page") {
				await raw("Page.addScriptToEvaluateOnNewDocument", { source: REACT_HOOK_SCRIPT });
				await raw("Runtime.evaluate", { expression: REACT_HOOK_SCRIPT });
			}
			await raw("Runtime.runIfWaitingForDebugger");
			sessions.set(sessionId, targetInfo);
			void sendS;
		}
	});
	await browser.send("Target.setAutoAttach", {
		autoAttach: true,
		waitForDebuggerOnStart: true,
		flatten: true,
	});
	// Also attach to already-existing targets
	const { targetInfos } = await browser.send("Target.getTargets");
	for (const ti of targetInfos)
		if (ti.type === "page")
			await browser
				.send("Target.attachToTarget", { targetId: ti.targetId, flatten: true })
				.catch(() => undefined);
	console.log("hook armed");
}

const main = await mainClient();
const probe = `(() => {
	const v = [...document.querySelectorAll('video')].find((x) => x.src || x.currentSrc);
	return { shell: !!document.querySelector('.editor-preview-stage'), video: v ? v.readyState : -1, skeleton: !!document.querySelector('[aria-label="Loading preview"]'), canvas: !!document.querySelector('.editor-preview-frame canvas'), hook: !!window.__REACT_DEVTOOLS_GLOBAL_HOOK__, rc: window.__rc?.commits ?? null };
})()`;
const mainExpr = `(async () => {
	const { webContents } = process.mainModule.require('electron');
	const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('windowType=editor'));
	if (!wc) return null;
	if (wc.isLoading()) return { loading: true };
	try { return await wc.executeJavaScript(${JSON.stringify(probe)}); } catch (e) { return { err: String(e) }; }
})()`;
let s = null;
while (performance.now() - t0 < 60000) {
	s = await main.evaluate(mainExpr).catch(() => null);
	if (s?.shell && !s.skeleton && s.video >= 2 && s.canvas) break;
	await sleep(50);
}
console.log("editor ready after", Math.round(performance.now() - t0), "ms", JSON.stringify(s));
main.close();
process.exit(0);
