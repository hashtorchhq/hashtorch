#!/usr/bin/env bash
# Hashtorch banner, rendered on this Mac with FLUX.2 klein (Hugging Face weights) through mflux. No text.
cd "$(dirname "$0")"
P="Wide panoramic landscape at dawn: lush emerald green rolling hills with soft mist in the valleys and warm golden light. On a rising line of successive hilltops stand tall stone signal beacons, like the rungs of a ladder climbing into the distance. The four nearest beacons burn with bright golden fire, glowing through the mist; the beacons further up the line are still dark and unlit. Calm, cinematic, epic sense of scale, photorealistic, fine detail, lots of open sky, no people, no text, no letters, no numbers, no logo, no watermark"
for s in 101 102 103; do [ -f banner-$s.png ] || ~/.local/bin/mflux-generate-flux2 --model mflux-community/flux2-klein-4b-mflux-q4 --base-model flux2-klein-4b --steps 8 --width 1536 --height 512 --seed $s --prompt "$P" --output banner-$s.png >/dev/null 2>&1; echo "done $s"; done
