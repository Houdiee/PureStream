#!/usr/bin/env bash
# Renders the store images to the repo's store/images/, and the link preview to public/og.png, with headless Chrome
# (`google-chrome` on the PATH) from the website's dev server: `bash shots/render.sh` with `pnpm run dev` running (localhost:5173).
set -euo pipefail
cd "$(dirname "$0")"
# Without the dev server every shot would be Chrome's error page, written over the real images.
curl -sf http://localhost:5173/shots/ >/dev/null || { echo "Start the dev server first: pnpm run dev" >&2; exit 1; }
images=../../store/images
mkdir -p "$images"
profile=$(mktemp -d)
trap 'rm -rf "$profile"' EXIT
shot() { # frame, width, height, file
  google-chrome --headless=new --user-data-dir="$profile" --hide-scrollbars --force-device-scale-factor=1 \
    --window-size="$2,$3" --virtual-time-budget=6000 --screenshot="$4" \
    "http://localhost:5173/shots/?frame=$1"
}
for n in 1 2 3 4 5; do shot "$n" 1280 800 "$images/screenshot-$n.png"; done
shot tile 440 280 "$images/promo-small.png"
shot marquee 1400 560 "$images/promo-marquee.png"
shot og 1200 630 "../public/og.png" # the link preview, deployed with the site
ls -1 "$images"
