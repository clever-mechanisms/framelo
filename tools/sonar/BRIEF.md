# Sonar fix brief (shared by all Sonar fix agents)

Framelo (Electron 43 + React 19 + Pixi screen recorder/editor, macOS only) was analysed by SonarQube with a
project profile "Framelo" (Sonar way minus: `globalThis` instead of `window`, React props read-only, `void`
operator, `<video>` captions). Your task file lists every open issue in your partition (file, line at scan
time, rule, message) plus the security hotspots in your files. Line numbers are from main d3c26a74; main is
now 56dffe91 (TS `lib` raised to ES2022, so `replaceAll`, `.at()`, `Object.hasOwn` type-check). Re-locate
each issue by content, not just line number.

## Goal
Fix every issue in your task file **in code**, properly, so it disappears on the next scan:
- No `// NOSONAR`, no blanket suppressions, no disabling Biome rules to make it pass.
- A genuine false positive (the rule is wrong about this code) is allowed but must be rare: leave the code,
  and list it in your report under "False positives" with the issue's file:line, rule and a one-line reason.
  The orchestrator marks those in SonarQube.
- Behaviour must not change (except where the issue is a real bug: then fix the bug and add a test).

## How to fix the common rules
- **S3776 Cognitive Complexity > 15**: extract well-named helpers / early returns / lookup tables until each
  flagged function is ≤ 15. Don't just move the complexity into one new giant helper (that helper gets
  flagged too). Keep helpers next to the code or in a sibling module. In hot paths (preview ticker, export
  frame loop, decode pipeline, audio processing) don't add per-frame allocations/closures: hoist helpers to
  module or class scope and pass values, don't create closures per frame.
- **S3358 nested ternaries**: `if`/`else`, a small helper returning early, or a lookup map. In JSX, compute
  the value above the `return` or split into a small component.
- **S1874 deprecated**: `MutableRefObject<T>` → `RefObject<T>` (React 19: `useRef<T>(x)` returns
  `RefObject<T>` with mutable `.current`); `FormEvent` → `SyntheticEvent`/`React.FormEvent` replacement per the
  React 19 types' deprecation note; deprecated lucide icons → the new icon names; Pixi deprecated signatures →
  the options-object form. Check the deprecation message in node_modules types for the intended replacement.
- **S6767 unused React props**: remove the prop from the type AND from every call site (call sites may be
  in other partitions' files — that's allowed for this one rule; keep those edits minimal).
- **S6861 mutable exports** (`electron/ipc/state.ts`): replace `export let x` + setter pairs with one exported
  state object (or getter functions) and update importers; keep semantics identical.
- **A11y (S6819, S6848, S1082, S6845, S6825, S6847)**: prefer the semantic element (`<output>` for status,
  `<button>` for clickable things, `<fieldset>`…) keeping the exact visual styling (reset default element
  styles with existing Tailwind classes); or add the proper keyboard handler/role. Check the Playwright
  selectors in `tests/ui` that target these elements by role/tag and keep them working.
- **S6544 promises misused**: wrap async handlers (`onClick={() => { void doIt(); }}` is NOT allowed since
  `void` operator rule is off but Biome may flag floating promises — use the codebase's existing pattern for
  fire-and-forget, e.g. `.catch(reportError)`), and don't use a Promise in a boolean condition.
- Small rules (replaceAll, RegExp.exec, optional chaining, `??`, readonly fields, `export … from`,
  `Number.isNaN`, `String.raw`, `.at()`, `remove()`, etc.): straightforward.

## Hotspots
For each hotspot in your file: if it's a real risk, fix it (e.g. super-linear regex → rewrite with bounded
quantifiers / no nested ambiguous quantifiers / non-regex parsing, and add a test with a long adversarial
input that runs fast; `Math.random()` used for temp file/dir names or ids that matter → `crypto.randomUUID()`
/ `crypto.randomBytes`). If it's safe (e.g. regex on a short, app-generated string; PATH lookup in a dev-only
build script; md5 used as a cache key), leave the code and list it under "Hotspots reviewed safe" with the
hotspot key and a one-line reason. List fixed hotspots under "Hotspots fixed" with their keys.

## Ownership / conflicts
Several agents work in parallel on disjoint partitions. Edit only files in your partition, except: call-site
updates forced by your change (unused props, renamed exports, state.ts accessors) — keep those minimal and
list them. Don't reformat files you don't otherwise change.

## Checks (all must pass before you report)
```
npx tsc --noEmit -p tsconfig.json
npx tsc --noEmit -p tsconfig.node.json
npx vitest run              # full suite at the end
npx biome check <the files you changed>   # no NEW diagnostics vs main
npm run -s i18n:check       # only if you touched locale strings
```
Don't run perf benchmarks (other agents are running tests in parallel; the orchestrator measures centrally
after merging). Don't launch the app, record, or play audio.

## Report
Branch + commits; count of issues fixed per rule; "False positives" list; "Hotspots fixed" (keys) and
"Hotspots reviewed safe" (key: reason); files touched outside your partition; anything you couldn't fix and
why; check results.
