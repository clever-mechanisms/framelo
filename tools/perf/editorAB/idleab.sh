#!/bin/zsh
# idleab.sh <rounds>: unprofiled editor idle CPU (15 s, paused), BASE vs NEW interleaved.
HERE=${0:A:h}; S=${HERE:h}
REPO=${HERE:h:h:h}
W=$REPO/.claude/worktrees
BASE=${BASE:-$W/speed-base}; NEW=${NEW:?NEW required}
export INPUT=$REPO/tools/perf/inputs/synth_60s_3440.mp4
for r in $(seq 1 ${1:-3}); do for side in base new; do
  $S/waitidle.sh 4 0 >/dev/null
  root=$([ $side = base ] && echo $BASE || echo $NEW)
  pkill -f "remote-debugging-port=9333" 2>/dev/null; sleep 1
  node $HERE/launch.mjs $root > /dev/null 2>&1; sleep 6
  echo "$side r$r load=$(sysctl -n vm.loadavg) $(node $HERE/idlecpu.mjs 15 idle 2>&1 | grep 'app CPU' | cut -c1-400)"
  pid=$(cat $HERE/app.pid 2>/dev/null); [ -n "$pid" ] && kill $pid 2>/dev/null; sleep 1.5
done; done
