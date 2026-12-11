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

# the packages: cage, Chromium (the desktop image has it), the sound server (the desktop image has it) and the sensor's
B=chromium
[ "$VERSION_CODENAME" = bookworm ] && B=chromium-browser
missing=()
for p in cage "$B" pipewire pipewire-pulse wireplumber python3-evdev python3-gpiozero curl; do
  dpkg -s "$p" >/dev/null 2>&1 || missing+=("$p")
done
if ((${#missing[@]})); then
  echo "installing ${missing[*]}"
  sudo apt-get update -q
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -q "${missing[@]}"
fi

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

# the sound card never sleeps between sounds (waking clips the start of a sound effect)
mkdir -p "$HOME/.config/wireplumber/wireplumber.conf.d"
cat > "$HOME/.config/wireplumber/wireplumber.conf.d/50-otp-show.conf" <<'EOF'
monitor.alsa.rules = [
  {
    matches = [ { node.name = "~alsa_output.*" } ]
    actions = { update-props = { session.suspend-timeout-seconds = 0 } }
  }
]
EOF

# the Wi-Fi never dozes (an SSH session and the page's update checks stay quick)
sudo tee /etc/NetworkManager/conf.d/otp-show.conf >/dev/null <<'EOF'
[connection]
wifi.powersave = 2
EOF

# a sensor on GPIO 17 types the mat's key (sensor.py)
echo uinput | sudo tee /etc/modules-load.d/otp-uinput.conf >/dev/null
sudo modprobe uinput
sudo install -m 755 "$HERE/sensor.py" /usr/local/bin/otp-sensor
if [ ! -f /etc/systemd/system/otp-sensor.service ]; then
  sudo tee /etc/systemd/system/otp-sensor.service >/dev/null <<'EOF'
[Unit]
Description=The tunnel show's sensor: GPIO 17 types the mat's key
After=systemd-modules-load.service

[Service]
Environment=PIN=17 ACTIVE=low
ExecStart=/usr/bin/python3 /usr/local/bin/otp-sensor
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
fi
sudo systemctl daemon-reload
sudo systemctl enable --now otp-sensor

echo "ready: $URL (restart to start it)"
