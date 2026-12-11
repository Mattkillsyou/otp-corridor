#!/bin/sh
# Runs inside cage on the Pi's HDMI screen from power on (setup.sh): the speakers' output, then Chromium full screen on
# the show, started again whenever it closes. The show's address is in ~/otp/url, the sound's output in ~/otp/audio
# (jack, hdmi or usb).
OTP=$HOME/otp
PROFILE=$OTP/chromium
BROWSER=$(command -v chromium || command -v chromium-browser)

# the sound out of the output picked, at full level (the show sets its own levels)
OUT=$(cat "$OTP/audio" 2>/dev/null || echo jack)
for i in $(seq 20); do
  ID=$(pw-dump 2>/dev/null | python3 -c '
import json, sys
want = {"jack": ("bcm2835", "headphones"), "hdmi": ("hdmi",), "usb": ("usb",)}.get(sys.argv[1], ("bcm2835",))
for o in json.load(sys.stdin):
    p = (o.get("info") or {}).get("props") or {}
    name = (p.get("node.name", "") + " " + p.get("alsa.card_name", "")).lower()
    if p.get("media.class") == "Audio/Sink" and any(w in name for w in want):
        print(o["id"])
        break' "$OUT")
  if [ -n "$ID" ]; then wpctl set-default "$ID"; wpctl set-volume "$ID" 1.0; wpctl set-mute "$ID" 0; break; fi
  sleep 1
done

# the very first start needs the site once (Wi-Fi may still be joining); after that the page's service worker holds it
[ -d "$PROFILE/Default/Service Worker" ] || for i in $(seq 120); do curl -fsI -m 4 "$(cat "$OTP/url")" >/dev/null 2>&1 && break; sleep 1; done

while :; do
  URL=$(cat "$OTP/url")
  # a power cut leaves Chromium marked as crashed and its profile locked: marked clean and unlocked, it starts with no
  # "Restore pages?" bubble
  rm -f "$PROFILE"/Singleton*
  sed -i 's/"exited_cleanly":false/"exited_cleanly":true/; s/"exit_type":"[^"]*"/"exit_type":"Normal"/' "$PROFILE/Default/Preferences" 2>/dev/null
  "$BROWSER" --kiosk --user-data-dir="$PROFILE" --ozone-platform=wayland \
    --autoplay-policy=no-user-gesture-required --noerrdialogs --disable-infobars --no-first-run --no-default-browser-check \
    --hide-crash-restore-bubble --disable-session-crashed-bubble --no-memcheck --password-store=basic \
    --check-for-update-interval=31536000 \
    --remote-debugging-port=9222 "$URL"
  sleep 3
done
