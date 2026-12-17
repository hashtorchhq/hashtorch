#!/usr/bin/env bash
# Kanari site images, rendered on this Mac with FLUX.2 klein (Hugging Face weights) through mflux. Prompts: shots.json.
cd "$(dirname "$0")"
STYLE="photorealistic, natural soft light, calm editorial photography, fine detail, no people, no text, no letters, no numbers, no logo, no watermark"
for id in $(python3 -c "import json;print(' '.join(json.load(open('shots.json'))))"); do
  [ -f "$id.png" ] && { echo "have $id"; continue; }
  p=$(python3 -c "import json,sys;print(json.load(open('shots.json'))[sys.argv[1]])" "$id")
  case $id in card-*) W=1024; H=768;; logo) W=1024; H=1024;; *) W=1536; H=864;; esac
  ~/.local/bin/mflux-generate-flux2 --model mflux-community/flux2-klein-4b-mflux-q4 --base-model flux2-klein-4b --steps 8 --width $W --height $H --seed 980519 --prompt "$p, $STYLE" --output "$id.png" >/dev/null 2>&1 && echo "done $id" || echo "FAILED $id"
done
echo ALL-DONE
