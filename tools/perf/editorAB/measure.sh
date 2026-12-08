#!/bin/zsh
# Usage: [BASE=<tree>] [NEW=<tree>] measure.sh <scenario> <rounds> [only]
# Interleaved A/B of the editor CDP scenarios (playback|seek|idle|drag|settings) on unminified dev builds.
# Each tree must have `npx vite build --minify false && npm run -s normalize:electron-main-cjs` done.
# only=base|new runs just one side (for a baseline).
set -u
HERE=${0:A:h}
SCEN=${1:-playback}
ROUNDS=${2:-2}
ONLY=${3:-}
REPO=${HERE:h:h:h}
W=$REPO/.claude/worktrees
BASE=${BASE:-$W/speed-base}
NEW=${NEW:-$W/speed}
export INPUT=${INPUT:-$REPO/tools/perf/inputs/synth_60s_3440.mp4}
run_variant() {
  local label=$1 root=$2
  pkill -f "remote-debugging-port=9333" 2>/dev/null; sleep 1
  echo "### $label ($root) $(date +%T) load=$(uptime | sed 's/.*averages: //')"
  node $HERE/launch.mjs $root 2>&1 | tail -1
  sleep 1
  node $HERE/hook-reload.mjs 2>&1 | tail -1
  sleep 2
  node $HERE/scenarios.mjs $SCEN ${label}_$SCEN 2>&1 | grep -E "^--- |pixi frames|long tasks|canvas2d|React commits|process CPU|renderer |main process|SEEK latency" | cut -c1-700
  local pid=$(cat $HERE/app.pid 2>/dev/null); [ -n "$pid" ] && kill $pid 2>/dev/null; sleep 1.5
}
for r in $(seq 1 $ROUNDS); do
  [ "$ONLY" != "new" ] && run_variant base_r$r $BASE
  [ "$ONLY" != "base" ] && run_variant new_r$r $NEW
done
