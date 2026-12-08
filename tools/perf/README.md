# Perf harnesses

Export bench and editor A/B profiling, both **invisible by default**: they launch Electron with `FRAMELO_E2E=1`
(accessory app, no Dock icon, no focus, opacity-0 windows; see `electron/e2eGuard.ts`). Check with
`tools/winwatch/winwatch 45` running alongside → "visible: none". `FRAMELO_E2E=0` makes a launch visible; only use it
when nobody is working at the machine. Every launch passes `--mute-audio`; the input has no audio track.

## Input

`tools/perf/inputs/synth_60s_3440.mp4` (3440x1440@60, 60 s, synthetic, no audio; 92 MB, gitignored — keep the local
copy) with its real cursor telemetry `synth_60s_3440.mp4.cursor.json`, plus three projects on it:
`plain_default.framelo` (editor defaults), `zoom_legacy.framelo` (legacy camera, motion blur, connected and auto
zooms), `zoom_timeline.framelo` (timeline camera). Projects store the clip's absolute path; the app also finds it by
name next to the project if the repo moves.

## Trees to compare

Each tree needs `node_modules` and an unminified build:

```
git worktree add --detach .claude/worktrees/perf-base <ref>
ln -s "$PWD/node_modules" .claude/worktrees/perf-base/node_modules
(cd .claude/worktrees/perf-base && npx vite build --config vite.config.ts --minify false)
```

The main checkout works as a tree too (after the same build).

## Export (headless bench export, 60 s → 2560x1440@30)

```
node tools/perf/bench/ab.mjs 3 tools/perf/inputs/plain_default.framelo \
  base "BENCH_WORKTREE=$PWD/.claude/worktrees/perf-base" new "BENCH_WORKTREE=$PWD"
```

Prints `medianMs` per variant (interleaved runs) and appends every run to `bench/results.jsonl`; outputs land in
`bench/out/` (both gitignored). Use `peakSummaryFootprintMB`, not `peakFootprintMB` (double counts). Frame check:
`node_modules/ffmpeg-static/ffmpeg -v error -i tools/perf/bench/out/<label>.mp4 -f framemd5 - | md5`.

Baselines (2026-10-24, invisible): plain_default 7.05–7.15 s, framemd5 `299d5eacbd563bc50d2a10c72b9bd582`;
zoom_legacy 7.1–7.4 s, `3dd47c7dfb5b8bb6099fe2e6d07bceb5`. VideoToolbox output can vary under heavy load (and on the
first run after a build): compare more than one run before calling a digest change a regression. The same check runs
as an e2e test: `E2E_PARITY_INPUTS=tools/perf/inputs npx playwright test -c playwright.electron.config.ts export-parity`.

## Editor (CDP profiles of a built tree, 10 s windows)

```
BASE=.claude/worktrees/perf-base NEW=$PWD zsh tools/perf/editorAB/measure.sh playback 3
BASE=… NEW=… zsh tools/perf/editorAB/measure.sh seek 2      # also: settings, drag, idle
```

Key lines: `renderer playback: … JS busy N ms`, `pixi frames drawn/s`, `SEEK latency`, process CPU %. `measure.sh`
injects a React commit hook (`hook-reload.mjs`) whose own cost ("hook walk cost") grows with the component tree; when
a profiled regression is about that size, measure unprofiled: `node launch.mjs <tree>` then
`node scenarios.mjs playback <label>` without `hook-reload.mjs`. `idleab.sh` measures idle CPU unprofiled.

Baselines (2026-10-24): playback JS busy ~390–400 ms/10 s unprofiled (~420–490 profiled), pixi ~58 fps, Tab CPU
~21 %, seek pixi-drawn median 7–10 ms.

Check `uptime` first and wait for load < 4 if you can; the scripts interleave variants. Run nothing heavy (vitest,
builds, Playwright) while measuring.
