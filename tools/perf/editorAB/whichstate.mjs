import { editorClient, RC_READ_EXPR, RC_RESET_EXPR, RC_STATE_EXPR, sleep } from "./lib.mjs";

const page = await editorClient();
await page.send("Runtime.enable");
const click = (sel) =>
	page.evaluate(
		`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`,
	);
await page.evaluate(
	`(() => { const d = document.querySelector('[role="dialog"]'); if (!d) return false; const b = d.querySelector('[aria-label="Close"]') || d.querySelector('button'); b?.click(); return true; })()`,
);
await sleep(300);
await page.evaluate(
	`(() => { if (window.__rc) window.__rc.walk = true; return !!window.__rc; })()`,
);
console.log("play:", await click('[aria-label="Play"]'));
await sleep(1500);
await page.evaluate(RC_RESET_EXPR);
await sleep(4000);
const read = await page.evaluate(RC_READ_EXPR);
const st = await page.evaluate(RC_STATE_EXPR);
await click('[aria-label="Pause"]');
console.log("commits", read.commits, "renders", read.fibersRendered);
console.log("stateChanges:", JSON.stringify(st.stateChanges));
console.log("commitLog:", JSON.stringify(st.commitLog.slice(0, 12)));
page.close();
