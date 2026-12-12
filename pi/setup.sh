#!/bin/bash
# The tunnel show on a Raspberry Pi 4 by the tunnel, with no screen, keyboard or network cable (Matt, 11 Dec 2026:
# "i would rather run it on the pi i would prefer to run it headless, and it boots on power on", "it will have wifi
# not ethernet", "i want to be able to update the show if possible").
#
# For Raspberry Pi OS (64-bit) as Raspberry Pi Imager writes it, with the Wi-Fi, a user and this PC's SSH key set
# there. tools/pi.mjs install copies this folder to the Pi and runs this as that user; run it again after any change.
# At power on the user logs in on the HDMI screen by itself and cage (a Wayland compositor for one full-screen app)
# runs kiosk.sh: Chromium full screen on the show. The page keeps every file offline and moves onto each new build by
# itself (show.html, ?kiosk), so a deploy reaches the Pi over its Wi-Fi with nothing to do here.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
OTP=$HOME/otp
URL=${1:-$(cat "$OTP/url" 2>/dev/null || echo 'https://otp-corridor.mattbrownthewebsite.com/nbc/?kiosk')}
. /etc/os-release
echo "$PRETTY_NAME on $(tr -d '\0' < /proc/device-tree/model)"

# the packages: cage, and Chromium and the sound server (the desktop image has both)
B=chromium
[ "$VERSION_CODENAME" = bookworm ] && B=chromium-browser
missing=()
for p in cage "$B" pipewire pipewire-pulse wireplumber curl; do
  dpkg -s "$p" >/dev/null 2>&1 || missing+=("$p")
done
if ((${#missing[@]})); then
  echo "installing ${missing[*]}"
  sudo apt-get update -q
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q "${missing[@]}"
fi

# the DMX box (dialout), the mat (input), the screen and the sound
sudo usermod -aG dialout,input,video,render,audio "$USER"

mkdir -p "$OTP"
install -m 755 "$HERE/kiosk.sh" "$OTP/kiosk.sh"
echo "$URL" > "$OTP/url"
[ -f "$OTP/audio" ] || echo jack > "$OTP/audio"
touch "$HOME/.hushlogin"

# the HDMI screen's console logs the user in at power on (no desktop), and that login runs cage
sudo raspi-config nonint do_boot_behaviour B2
if ! grep -q 'otp/kiosk.sh' "$HOME/.profile"; then
  cat >> "$HOME/.profile" <<'EOF'

# the tunnel show (pi/setup.sh): on the HDMI screen, full screen; when it closes the console logs in and starts it again
if [ "$(tty)" = /dev/tty1 ] && [ -z "$WAYLAND_DISPLAY" ]; then cage -d -- "$HOME/otp/kiosk.sh"; sleep 3; exit; fi
EOF
fi

# Chromium lets the show's page use the DMX box (any FTDI chip: ENTTEC Open DMX and Pro, DMXking) with no click, and
# play sound with none
for d in /etc/chromium/policies/managed /etc/chromium-browser/policies/managed; do
  sudo mkdir -p "$d"
  sudo tee "$d/otp-show.json" >/dev/null <<'EOF'
{
  "SerialAllowUsbDevicesForUrls": [
    { "devices": [{ "vendor_id": 1027 }], "urls": ["https://otp-corridor.mattbrownthewebsite.com"] }
  ],
  "AutoplayAllowed": true,
  "TranslateEnabled": false,
  "BrowserSignin": 0
}
EOF
done

# the sound card never sleeps between sounds (waking clips the start of a sound effect), and the sound gets a deeper
# buffer: under the show's load PipeWire's default 512 frames ran the headphone jack dry 582 times in 100 minutes
# (Matt, 11 Dec: "the audio is stuttering"); 2048 frames is 43 ms, which the page's timing allows for (lat())
mkdir -p "$HOME/.config/wireplumber/wireplumber.conf.d" "$HOME/.config/pipewire/pipewire.conf.d"
cat > "$HOME/.config/wireplumber/wireplumber.conf.d/50-otp-show.conf" <<'EOF'
monitor.alsa.rules = [
  {
    matches = [ { node.name = "~alsa_output.*" } ]
    actions = { update-props = { session.suspend-timeout-seconds = 0, api.alsa.period-size = 1024, api.alsa.headroom = 2048 } }
  }
]
EOF
cat > "$HOME/.config/pipewire/pipewire.conf.d/50-otp-show.conf" <<'EOF'
context.properties = { default.clock.min-quantum = 2048 }
EOF

# the Wi-Fi never dozes (an SSH session and the page's update checks stay quick)
sudo tee /etc/NetworkManager/conf.d/otp-show.conf >/dev/null <<'EOF'
[connection]
wifi.powersave = 2
EOF

# A sensor on the Pi's pins is a key, which the page takes as the mat (show.html, matKey): an IR break-beam receiver,
# a pressure mat or a switch between GPIO 17 (pin 11) and GND (pin 9) types T while it is broken or pressed. For a PIR
# (its output high while it sees someone) change active_low=1,gpio_pull=up to active_low=0,gpio_pull=down. The pins
# take 3.3 V: never a 5 V signal (an HC-SR04's echo) straight to a pin.
BOOT=/boot/firmware
[ -f $BOOT/config.txt ] || BOOT=/boot
grep -q '^dtoverlay=gpio-key,gpio=17' $BOOT/config.txt ||
  printf '\n# the tunnel show: a sensor on GPIO 17 types T (pi/setup.sh)\ndtoverlay=gpio-key,gpio=17,active_low=1,gpio_pull=up,keycode=20,label=otp-sensor\n' | sudo tee -a $BOOT/config.txt >/dev/null
# the video decoder's memory: at the default 76M (56M for the decoder) three portrait clips at once ran it out
# (vcgencmd get_mem reloc 0M) and every clip played as flat grey (11 Dec)
grep -q '^gpu_mem=' $BOOT/config.txt ||
  printf '\n# the tunnel show: room for three clips in the video decoder (pi/setup.sh)\ngpu_mem=256\n' | sudo tee -a $BOOT/config.txt >/dev/null

# HDMI on at 1080p even when the projector is off at power on and switched on later
if ! grep -q 'vc4.force_hotplug' $BOOT/cmdline.txt; then
  sudo cp $BOOT/cmdline.txt $BOOT/cmdline.txt.otp-bak
  sudo sed -i '1 s/$/ vc4.force_hotplug=1 video=HDMI-A-1:1920x1080@60D/' $BOOT/cmdline.txt
fi

echo "ready: $URL (restart to start it)"
