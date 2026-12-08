# Quality gates

`npm run quality` checks the code against the thresholds in `quality.config.json` and writes
`quality-report.md` and `quality-report.json` (gitignored) listing every violation. It exits 1
when a gate fails and 2 when the checker itself breaks.

| Script | What it runs |
| --- | --- |
| `npm run quality` | Everything. Runs `vitest run --coverage` first when `coverage/lcov.info` is missing or older than any file under `src/`, `electron/`, `shared/` or `vitest.config.ts` (`--fresh-coverage` forces it, `--no-coverage-run` skips it). |
| `npm run quality:metrics` | Complexity, Halstead, file size and CRAP. Uses the existing lcov; CRAP is skipped when it is missing or stale. |
| `npm run quality:dead` | knip plus the class member check. |
| `npm run quality:dup` | jscpd. |
| `npm run quality:layering` | The layering rule (imports across layers). |

Coverage and CRAP are only judged on an lcov that is newer than the sources: with
`--no-coverage-run` (or `quality:metrics`) and a missing or stale `coverage/lcov.info`, both gates
report SKIP. Run `npm run coverage:all` first to check them. `npm run verify` and the pre-push hook
(`.githooks/pre-push`) use `--no-coverage-run`.

`node scripts/quality/check.mjs coverage` checks only line coverage. The coverage run passes
`--coverage.reportOnFailure`, so a failing test still produces lcov; the coverage gate then fails
and points at `quality-report.vitest.log`.

## Gates

Measured files: `src/**/*.{ts,tsx}`, `electron/**/*.ts`, `shared/**/*.ts`, `scripts/**/*.mjs`,
minus tests, `*.d.ts`, `**/testing/**`, `audit/` and build output (`quality.config.json`
`sources`). The native helpers' Swift sources (`electron/native/**/*.swift`) count toward the
file-size gate only. A function is any function declaration or expression, arrow function, method,
getter, setter or constructor with a body. Nested functions are measured on their own and
excluded from their parent's numbers.

- **Cyclomatic complexity** (max 21): 1 + `if`, `?:`, non-default `case`, `for`/`for-in`/`for-of`/
  `while`/`do`, `catch`, `&&`, `||`, `??`, `&&=`/`||=`/`??=`, optional chaining (`?.`) and
  default values (parameters and destructuring). This is ESLint's `complexity` rule (classic
  variant); `metrics.cyclomatic` turns the `?.` and default-value counts off.
- **Cognitive complexity** (max 15): SonarJS S3776 as SonarQube reports it per function. +1 plus
  the current nesting for `if`, `?:`, `switch`, loops and `catch`; +1 flat for `else if`, `else`
  and labelled `break`/`continue`; +1 per run of `&&` in a boolean chain (SonarJS does not count
  `||`/`??`; `metrics.cognitive.countOrAndNullishSequences` counts them as the whitepaper does);
  logical chains of one operator directly in JSX `{…}` are free. Nesting comes from the bodies of
  those structures. Two deliberate extras: +1 per direct recursive call (whitepaper; set
  `countRecursion` to false to match Sonar exactly), and Sonar's quirk that a function used as a
  `?:` branch leaves the rest of the enclosing function one level deeper is reproduced.
- **Halstead difficulty** (< 80): D = (n1 / 2) × (N2 / n2) over the tokens of the function body.
  Operands: identifiers, literals (number, string, template parts, regex, JSX text), `this`,
  `super`, `true`, `false`, `null`. Operators: every other token (keywords and punctuation), with
  closing brackets counted with their opener and `;` ignored. TypeScript-only syntax (annotations,
  type arguments, `as`/`satisfies` types, non-null `!`, local type declarations) is skipped.
- **Lines of code per file** (< 500): NCLOC, the lines holding at least one token (comments and
  blank lines, including blank lines inside JSX text, don't count). Swift files are scanned by
  `swiftNcloc.mjs`: `//` and nested `/* */` comments don't count, string literals (plain,
  multi-line, raw) do.
- **CRAP** (< 25): comp² × (1 − cov)³ + comp, with comp the cyclomatic complexity and cov the
  share of the function's instrumented lines (lcov `DA`) that ran, not counting the interior lines
  of nested functions. A file missing from lcov counts as 0% covered. `scripts/**` is not in the
  coverage run, so it gets no CRAP score. Functions listed in `crap-accepted.json` (complex code
  the e2e safety rules keep out of tests: real recording, HUD drag, the network updater, WebCodecs
  and audio fallbacks, native export error paths; accepted 2026-10-23) don't fail the gate. Entries
  are keyed by file and function name, and each entry accepts exactly one function: when a file has
  more same-named violations (`… › ipc.handle(…) callback`) than entries for that name, the extra
  ones fail. Move an entry with its function, delete the ones the report calls stale, never add one.
- **Line coverage** (> 80%): LH / LF summed over `coverage/lcov.info`. `vitest.config.ts` applies
  the same threshold to `vitest --coverage` only when `FRAMELO_COVERAGE_GATE=1`, so
  `npm run test:coverage` keeps feeding SonarQube until the target is met.
- **Dead code** (0): every knip issue (`knip.json`: unused files, dependencies, exports, types,
  enum members, duplicate exports, unlisted or unresolved imports) plus unused class members.
  knip 6 dropped class members, so `classMembers.mjs` asks the TypeScript language service for
  references to each non-private, non-override method, property and accessor; a member nobody
  refers to, or that is only ever written, is reported. Uses through `any` are invisible to it,
  and members that implement a library type count as used. Tag a member `/** @public */` when it
  is used by something the checker can't see.
- **Duplication** (0 clones): jscpd (`.jscpd.json`, 50-token minimum) over `src`, `electron`,
  `shared` and `scripts`, tests excluded.
- **Layering** (0 imports): files under `src/lib/**` and `shared/**`, tests included, must not
  import from `src/components/` (`gates.layering.rules` in `quality.config.json`).
  `layering.mjs` parses each file with TypeScript and checks every module specifier: `import`
  and `export … from`, `import()`, `typeof import()`, `require()` and `vi.mock`/`vi.doMock`/
  `vi.importActual`. An `@/` specifier maps to `src/`, a relative one is resolved against the
  importing file; the result fails when it is `src/components` or lies below it. Each violation
  is reported as `file:line` with the import. Biome's `noRestrictedImports` (an override in
  `biome.json`) flags the same imports in the editor, matching the specifier text only, so it
  also flags a relative `../components/…` that would stay inside `src/lib`; this gate is the one
  that counts.
