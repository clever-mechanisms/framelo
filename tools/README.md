# Development tools

Local tooling for working on Framelo. Nothing here ships in the app or runs in CI.

| Folder | What it is |
| --- | --- |
| `perf/` | Invisible export bench and editor A/B profiling harnesses, plus the synthetic input clip and projects. See `perf/README.md`. |
| `winwatch/` | Tiny macOS tool that samples on-screen windows and reports any visible Framelo/Electron window. Build: `/usr/bin/xcrun swiftc -O tools/winwatch/main.swift -o tools/winwatch/winwatch`; run `tools/winwatch/winwatch <seconds>` next to an e2e or perf run → "visible: none". |
| `sonar/` | `sq.py`: SonarQube Web API client (`sq.py GET <api/path?query>`, `sq.py POST <api/path> key=value …`). Reads the server and token from the untracked `.sonar.txt` and never prints the token. The server is on the LAN, so it needs the command sandbox off. `BRIEF.md`: brief for agents fixing Sonar issues. |
| `orchestration/` | Scripts the quality-round orchestrator used: `postmerge.sh <log>` (tsc ×3, vitest, Biome, quality, build + CJS smoke, UI suite, e2e suite after each merge) and `sonar-status.sh` (waits for the analysis, prints the gate, key measures, open issues and hotspots). |
| `agents/` | Briefs given to parallel agents: `AGENT-BRIEF.md` (worktree setup, safety rules, checks, report format), `rules.md`, `WAVE-BRIEF.md` (structure splits), `E2E-BRIEF.md` (coverage through real flows). Update the base commit and task details before reusing them. |

Safety rules that apply to all of them: never make a window visible or take focus while someone works at the machine
(only `FRAMELO_E2E=1` launches), never record, play audio or change volume, never push to any remote.
