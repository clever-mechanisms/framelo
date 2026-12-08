# Performance backlog

Written 21 October 2026 against `main` at `7c9d9cb6` (M4 Max, 3440×1440 display). These are the
bottlenecks that were measured during the October perf pass but not implemented. Each entry says where
the time goes, where the code is, what to change, and how to prove it. The rule from the local ledger
applies: measure before and after with interleaved runs (median of at least 2), and revert anything
that lands within noise.

## Status after the 22 October speed pass

Measured on packaged apps (and unminified dev builds for the editor scenarios) against the cap-ports base
`1a8747c3`, idle machine, interleaved, medians of 3.

| Item | Outcome | Measured |
| --- | --- | --- |
| 1. Background system + mic mix | Shipped | Stop IPC 437 → 280 ms, editor shown 548 → 489 ms; the mix starts 1.5 s after Stop (or at once when export, copy or reveal needs it); kill -9 during or after the mix is re-mixed silently at the next launch |
| 2. Set the video `src` earlier | Dropped | The preloaded element starts the request ~40 ms earlier but delays the shell render; `canplay` 569 → 600 ms |
| 3. Memoize the `TimelineEditor` subtree | Shipped | Playback renderer JS 699 → 514 ms per 10 s, DOM mutations 1336 → 816, Tab CPU 26.3 → 22.5 % |
| 4. `protocol.handle` media | Shipped (`framelo-media:`) | Main-process JS per seek ≈11 → 3.6 ms; `net.fetch` ignores Range for `file:` here, so the handler serves byte ranges itself |
| 5. Per-window locales and HeroUI CSS | Dropped | Bytes drop a lot, but every timing moved ≤ 15 ms, inside the run-to-run spread |
| 6. Stop Pixi's system ticker when idle | Shipped | Editor idle Tab CPU 3.3 → 0.0 %, GPU 1.7 → 0.0 % |

## Baseline the backlog is measured against

| Metric | Value at `7c9d9cb6` |
| --- | --- |
| Record click → countdown "3" visible | 292 ms (countdown window DOM ready at 125 ms) |
| Stop → editor window shown / video `loadstart` / `canplay` / skeleton gone | 199 / 309 / 421 / 452 ms |
| Stop IPC done / preview playable, system + mic audio, 10 s recording | 314 / 655 ms (10 ffmpeg spawns) |
| Editor playback, renderer JS busy per 10 s / Tab CPU | 424 ms / 21 % |
| Editor seek → first composed frame | 7.8–9.0 ms (main process ~9 ms CPU per seek) |
| Launch → HUD interactive (warm) | 363 ms |
| Editor idle CPU (Tab process) | ~0.5 % |
| Export 60 s 1440p, plain / trimmed | 7.28 s / 7.23 s (encoder-bound, see "Do not re-test") |

## 1. Run the system + mic mix after Stop in the background

**Needs a product decision before coding.**

- **Where the time goes.** With system and microphone audio enabled, the Stop IPC takes ~314 ms:
  helper stop ~160 ms (three writers finishing), the ffmpeg mix ~80 ms, two post-mix checks ~60 ms,
  sidecar probes ~10 ms. The mix and its checks are ~140 ms on the critical path, and the editor does
  not need them: it already plays the unmixed MP4 plus the `.system`/`.mic` sidecars.
- **Code.** `electron/ipc/register/recording.ts` (the `stop-native-screen-recording` handler, the
  `muxNativeMacRecordingWithAudio(..., { freshRecording: true })` call around line 1400 and the
  recovery path just below it); `electron/ipc/recording/mac.ts` (`muxNativeMacRecordingWithAudio`,
  `assertRequestedMacAudioArtifacts`); `electron/ipc/recording/macInlineAudio.ts`
  (`mixNativeMacAudioIntoVideo`, `readRecordingDurationSeconds`).
- **Change.** Return from Stop once the helper has exited and the sidecars are moved into place. Run
  the mix and the two validations afterwards and publish a "mix ready" event (or a per-project
  promise the export and share paths await). Crash recovery must treat an unmixed MP4 with sidecars
  as a valid, finished recording.
- **Decision needed.** For a short window the project's MP4 has no embedded mixed track. Export and
  any "reveal in Finder" / share action have to wait for the mix or mix on demand. Decide whether
  that is acceptable or whether the mix should stay synchronous.
- **Expected gain.** Stop IPC ~314 → ~170 ms; preview playable ~655 → ~520 ms.
- **Proof.** Packaged app, 10 s recording with `AUDIO=1` on the Record/Stop CDP flow, medians of 3,
  interleaved with the baseline build. Confirm ffmpeg spawn count and that the final MP4 still has
  the mixed track once the background job finishes.

## 2. Set the editor video `src` earlier at Stop

- **Where the time goes.** After Stop, the editor window is shown at ~199 ms but the `<video>`
  element only fires `loadstart` at ~309 ms. The element is created by `VideoPlayback` inside
  `EditorVideoPreview` → `EditorPreviewPanel` → `EditorShell`, and `EditorShell` renders the whole
  shell (settings panel, timeline, dialogs) only after the project finishes loading; until then it
  shows `EditorLoadingSkeleton`. The media fetch therefore waits for project load plus the first full
  shell render.
- **Code.** `src/components/video-editor/layout/EditorShell.tsx` (loading branch near line 171, the
  `EditorPreviewPanel` mount near line 304); `src/components/video-editor/layout/EditorPreviewPanel.tsx`;
  `src/components/video-editor/VideoPlayback.tsx` (`src={videoPath}` near line 2998,
  `usePreviewVideoReady`); `src/components/video-editor/project/useEditorProjectController.ts` (the
  point where the video path is known).
- **Change.** As soon as the video path is known, start loading the media before the shell renders:
  either mount a hidden `<video preload="auto">` with the final URL and hand the element to
  `VideoPlayback` through a ref, or issue the first byte-range request so the media server and
  Chromium's cache are warm when the real element mounts. The HTTP cache path is simpler; the shared
  element path saves the full `loadstart → canplay` chain.
- **Expected gain.** `loadstart` ~100 ms earlier; skeleton gone ~452 → ~350 ms.
- **Proof.** Record/Stop CDP flow without audio, 6 s recordings, medians of 3, interleaved. Watch
  `loadstart`, `canplay`, skeleton-gone and the IPC count (must not regress the asset-base-path
  cache).

## 3. Memoize the `TimelineEditor` subtree

- **Where the time goes.** Playback still costs 424 ms of renderer JS per 10 s. About 100 ms is the
  `TimelineEditor` subtree re-rendering on every ~20 Hz playhead commit: `EditorTimelinePanel`
  subscribes to the playhead store (for the caption highlight and the active clip's audio settings)
  and passes fresh props into `TimelineEditor`, a 550-line `forwardRef` component that is not
  memoized. The per-frame playhead line already bypasses React through `editorPlayheadChannel`, so
  the subtree has nothing time-dependent to draw on each commit.
- **Code.** `src/components/video-editor/timeline/TimelineEditor.tsx`;
  `src/components/video-editor/layout/EditorTimelinePanel.tsx`;
  `src/components/video-editor/videoPlayback/playheadStore.ts` and `playbackTimeThrottle.ts` for
  the two playhead channels.
- **Change.** Wrap `TimelineEditor` in `memo` and keep its props referentially stable (callbacks via
  `useCallback`/refs, derived arrays via `useMemo`). Move the two playhead-dependent pieces into leaf
  subscribers inside the timeline (a caption-highlight component and an active-clip settings
  component that call `usePlayheadTime()` themselves) so `EditorTimelinePanel` no longer subscribes.
- **Expected gain.** Renderer JS during playback ~424 → ~320 ms per 10 s; Tab CPU ~21 → ~19 %.
- **Proof.** Unminified builds (`npx vite build --minify false`) of both trees, the editor CDP
  playback scenario (JS busy ms, DOM mutations, Tab CPU), 2 interleaved rounds. Confirm the caption
  highlight and clip audio controls still follow the playhead.

## 4. Serve media through `protocol.handle` instead of the Node HTTP server

- **Where the time goes.** Editor media is served by a Node `http` server in the main process
  (`electron/mediaServer.ts`: `createServer`, `resolveHttpByteRange`, a read stream per request).
  Every seek issues one or more Range requests, and each costs the main process ~9 ms CPU plus a
  hop through Node's event loop. During scrubbing the main process competes with IPC for that time.
- **Code.** `electron/mediaServer.ts` (`ensureMediaServer`, `getMediaServerBaseUrl`,
  `isAllowedMediaPath`); every caller of `getMediaServerBaseUrl` that builds media URLs;
  `electron/rendererServer.ts` is a separate server for the packaged renderer and is not part of
  this change.
- **Change.** Register a privileged custom scheme before `app.whenReady()`
  (`protocol.registerSchemesAsPrivileged` with `stream: true`, `supportFetchAPI: true`), then
  `protocol.handle(scheme, request => net.fetch(pathToFileURL(resolvedPath), { headers }))` after
  the same `isAllowedMediaPath` check. Chromium's network service then reads the file itself. Verify
  first that Range headers pass through `net.fetch` for `file:` URLs so seeking still works; if they
  do not, build the `Response` from a `fs.createReadStream` slice, which still removes the TCP and
  CORS hops.
- **Expected gain.** Main-process CPU per seek ~9 ms → near 0; removes the loopback port and the CORS
  allow-list.
- **Proof.** Editor CDP seek scenario (main-process CPU, seek → first frame), plus the Record/Stop
  flow to confirm `loadstart`/`canplay` do not regress. Check webcam and imported-audio playback,
  which use the same URLs.

## 5. Stop loading all locales and the full HeroUI stylesheet in every window

- **Where the time goes.** `src/contexts/I18nContext.tsx` statically imports all seven translation
  namespaces for every language, so about 207 KB of locale JSON is parsed by every window, including
  the HUD, the countdown, the launch window and the update toast. `src/index.css` imports
  `@heroui/styles`, which puts 382 KB of HeroUI component CSS into the single shared
  `dist/assets/index-*.css` (478 KB) that every window loads, although only the editor uses most of
  those components.
- **Code.** `src/contexts/I18nContext.tsx`; `src/i18n/locales/*`; `src/index.css`; `src/App.tsx`
  (per-window `windowLoaders`); `vite.config.ts` for CSS splitting.
- **Change.** Load locale JSON with dynamic `import()` keyed by the active language (plus the `en`
  fallback), and only the namespaces a window type needs (the HUD and countdown need `common` and
  `launch`). Split the stylesheet so the HUD, countdown, launch and update-toast entries load a
  slim sheet (tokens and Tailwind) and the editor entry adds HeroUI. Keep the existing `i18n:check`
  script green.
- **Expected gain.** Shorter script evaluation and style recalculation in every window. Candidates to
  move: Launch → HUD interactive (363 ms), countdown window DOM ready (125 ms after Record) and the
  editor's first paint (363 ms after Stop).
- **Proof.** Launch CDP flow (`launch.mjs 3 plain`) and the Record/Stop flow, medians of 3,
  interleaved. Also compare `dist/assets` sizes per window chunk before and after.

## 6. Stop Pixi's system ticker while the preview is idle

- **Where the time goes.** `VideoPlayback` creates its Pixi `Application` with `sharedTicker: false`
  and stops its own ticker when nothing changes (`sleepWhenIdle`, near line 1863 of
  `src/components/video-editor/VideoPlayback.tsx`). Pixi's global `Ticker.system` still auto-starts
  and keeps a 60 Hz `requestAnimationFrame` loop alive for the whole editor session, which is the
  bulk of the ~0.5 % idle Tab CPU.
- **Code.** `src/components/video-editor/VideoPlayback.tsx` (renderer init near line 1850, the
  `sleepWhenIdle` callback, `wakeRenderer`); `src/components/video-editor/videoPlayback/` for the
  renderer helpers.
- **Change.** After the application is initialised, call `Ticker.system.stop()` and restart it
  together with the app ticker in `wakeRenderer` (or drive whatever Pixi registered on it from the
  app ticker). Check what uses the system ticker in the installed Pixi version before relying on
  it being idle-safe: video texture auto-update and any internal GC listeners must still run while
  playing.
- **Expected gain.** Editor idle Tab CPU ~0.5 % → ~0.1 %; no change during playback.
- **Proof.** Editor CDP idle scenario (Tab process CPU over 10 s) before and after, then the
  playback and seek scenarios to confirm no regression.

## Do not re-test

- **Export encoder throughput.** VideoToolbox H.264 at 2560×1440 tops out at ~250 fps on this
  machine (1 session 248 fps, 2–4 sessions ~270 aggregate, HEVC 239, 1080p 417, RealTime 95).
  Queue depth, parallel encoders and every VideoToolbox speed flag change nothing. Chromium's
  WebCodecs path reaches 260 fps with the app's configuration, and the export decode loop already
  runs at ~257 fps. Only non-encode stages can still be cut.
- **Reverted as within noise.** Overlapping metadata load with native export session start
  (2–27 ms); creating the HUD before dock, tray and servers at launch (371 → 363 ms); preparing the
  countdown window from the renderer (delayed the helper spawn by ~20 ms; the main-side prepare
  shipped instead).

## Measuring

The local `LEDGER.md` (excluded from git) holds the ground rules, the raw numbers behind the
baseline table and the description of the CDP harnesses: a headless export bench driven by
`FRAMELO_SMOKE_EXPORT=1`, an editor profiler (playback, seek, drag, settings, idle scenarios with JS
busy time, React commits, DOM mutations and process CPU), and a packaged-app Record/Stop flow with an
audio toggle. Live UI tests need an unlocked screen and must not record the second display.
