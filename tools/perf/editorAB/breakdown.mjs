import { editorClient, PROBES_EXPR, RC_RESET_EXPR, sleep } from "./lib.mjs";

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
await page.evaluate(PROBES_EXPR);
await page.evaluate(
	`(() => { if (window.__rc) window.__rc.walk = true; return !!window.__rc; })()`,
);
await click('[aria-label="Play"]');
await sleep(1500);
await page.evaluate(RC_RESET_EXPR);
await page.evaluate("window.__p.reset()");
await sleep(4000);
const out = await page.evaluate(`(() => {
  const s = window.__rc; const all = [...s.components.entries()].sort((a, b) => b[1] - a[1]);
  const named = all.filter(([n]) => /SettingsPanel|EditorSidebar|EditorShell|VideoEditor|EditorHeader|EditorDialogs|Dashboard|TimelineEditor|TimelineCanvas|VideoPlayback|EditorPreviewPanel|EditorTimelinePanel|EditorVideoPreview|PlaybackCursor|ClipFilmstrip|KeyframeMarkers|Item|Row|Track|CaptionList|WebcamCrop|PlayheadTimeLabel|Toaster|Onboarding|RecordingLibrary|Announcement/.test(n));
  const total = all.reduce((a, [, c]) => a + c, 0);
  const strict = [...(s.componentsStrict ?? new Map()).entries()].sort((a, b) => b[1] - a[1]);
  return { commits: s.commits, total, top: all.slice(0, 45), named, mutations: window.__p.mutations, strictTotal: s.strictRendered ?? 0, strictTop: strict.slice(0, 40) };
})()`);
await click('[aria-label="Pause"]');
console.log(
	"commits",
	out.commits,
	"total renders",
	out.total,
	"per commit",
	Math.round(out.total / out.commits),
	"DOM mutations",
	out.mutations,
);
console.log(
	"STRICT renders (props/state changed):",
	out.strictTotal,
	"per commit",
	Math.round(out.strictTotal / out.commits),
);
console.log("strictTop:", JSON.stringify(out.strictTop));
console.log("named(loose):", JSON.stringify(out.named));
page.close();
