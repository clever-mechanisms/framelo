#!/bin/zsh
# Render the README animations (.github/assets/*.webp) and the onboarding banner from the app
# itself, with a scripted demo recording: no personal data, nothing on this Mac is touched.
# Needs ffmpeg and img2webp (brew install ffmpeg webp) and Playwright's Chromium
# (npx playwright install chromium). --encode-only reuses the last film.
set -euo pipefail

ROOT=${0:A:h:h}
OUT="$ROOT/scripts/readme/.out"
cd "$ROOT"
mkdir -p "$OUT" .github/assets

if [[ "${1:-}" != "--encode-only" ]]; then
  echo "==> Rendering the demo recording"
  node scripts/readme/render-demo-recording.mjs "$OUT"
  echo "==> Filming Framelo"
  npx playwright test -c scripts/readme/playwright.config.ts
fi

# encode <name> <width> <ffmpeg input args...>: frames at 15 fps, then one animated WebP.
encode() {
  local name=$1 width=$2
  shift 2
  local frames="$OUT/$name/webp-frames"
  local filter="fps=15,scale=${width}:-2:flags=lanczos"
  [[ -f "$OUT/$name/crop.txt" ]] && filter="$(<"$OUT/$name/crop.txt"),$filter"
  rm -rf "$frames" && mkdir -p "$frames"
  ffmpeg -loglevel error -y "$@" -vf "$filter" "$frames/%04d.png"
  local files=("$frames"/*.png)
  echo "==> $name.webp (${#files} frames at 15 fps)"
  local args=()
  for i in {1..${#files}}; do
    # 15 fps: alternate 67/66 ms so the total stays exact.
    args+=(-d $(( (i * 1000 + 7) / 15 - ((i - 1) * 1000 + 7) / 15 )) "${files[$i]}")
  done
  img2webp -loop 0 -lossy -q 78 -m 6 "${args[@]}" -o ".github/assets/$name.webp" >/dev/null
  ls -lh ".github/assets/$name.webp" | awk '{print "    " $5}'
}

encode showcase 1200 -i "$OUT/result.mp4"
encode editor 1200 -f concat -safe 0 -i "$OUT/editor/frames.txt"
encode recorder 1000 -f concat -safe 0 -i "$OUT/recorder/frames.txt"

echo "==> Onboarding banner"
# A wide strip from the top of the first frame: the window title bar, header and first cards.
ffmpeg -loglevel error -y -ss 0.4 -i "$OUT/result.mp4" -frames:v 1 \
  -vf "crop=iw:ih*0.6:0:0,scale=1600:-2:flags=lanczos" public/onboarding/banner.png
ls -lh public/onboarding/banner.png | awk '{print "    " $5}'
