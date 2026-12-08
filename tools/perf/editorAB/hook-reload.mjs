// Inject the React commit hook on next document and reload the editor page.
import { editorClient, REACT_HOOK_SCRIPT, sleep } from "./lib.mjs";

const page = await editorClient();
await page.send("Page.enable");
await page.send("Page.addScriptToEvaluateOnNewDocument", { source: REACT_HOOK_SCRIPT });
const origin0 = await page.evaluate("performance.timeOrigin");
const t0 = performance.now();
await page.send("Page.reload", { ignoreCache: false });
await sleep(300);
console.log(
	"timeOrigin changed:",
	(await page.evaluate("performance.timeOrigin").catch(() => null)) !== origin0,
);
let s = null;
while (performance.now() - t0 < 60000) {
	s = await page
		.evaluate(
			`(() => { const v = [...document.querySelectorAll('video')].find((x) => x.src || x.currentSrc); return { shell: !!document.querySelector('.editor-preview-stage'), video: v ? v.readyState : -1, skeleton: !!document.querySelector('[aria-label="Loading preview"]'), canvas: !!document.querySelector('.editor-preview-frame canvas'), hook: !!window.__REACT_DEVTOOLS_GLOBAL_HOOK__, rc: window.__rc?.commits ?? null, api: !!window.electronAPI }; })()`,
		)
		.catch(() => null);
	if (s?.hook && s?.shell && !s.skeleton && s.video >= 2 && s.canvas) break;
	await sleep(50);
}
console.log(
	"reloaded editor ready after",
	Math.round(performance.now() - t0),
	"ms",
	JSON.stringify(s),
);
page.close();
