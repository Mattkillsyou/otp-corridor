#!/usr/bin/env python3
# A sensor wired to the Pi starts the welcome, as the mat does: on each trip it types the key W, which the show's page
# takes as the mat (show.html, matKey). setup.sh runs it as the service otp-sensor.
#   An IR break-beam receiver, a pressure mat or a switch: its output (or one wire) to GPIO 17 (pin 11), and GND (pin 9).
#     It fires when the pin goes low (ACTIVE=low, the default).
#   A PIR: its output to GPIO 17, power from 5V (pin 2) and GND; ACTIVE=high in /etc/systemd/system/otp-sensor.service.
#   Never a 5 V signal straight to a pin (an HC-SR04's echo): the pins take 3.3 V.
import os
import time
from signal import pause

from evdev import UInput, ecodes as e
from gpiozero import DigitalInputDevice

PIN = int(os.environ.get('PIN', '17'))
LOW = os.environ.get('ACTIVE', 'low') != 'high'
REARM = 1.5  # nothing there this long before it fires again (as trigger/trigger.ino)

keys = UInput({e.EV_KEY: [e.KEY_W]}, name='otp-sensor')
sensor = DigitalInputDevice(PIN, pull_up=LOW, bounce_time=0.02)
last = -REARM


def tripped():
    global last
    now = time.monotonic()
    if now - last >= REARM:
        keys.write(e.EV_KEY, e.KEY_W, 1)
        keys.syn()
        time.sleep(0.05)
        keys.write(e.EV_KEY, e.KEY_W, 0)
        keys.syn()
        print('tripped', flush=True)
    last = now


def cleared():
    global last
    last = time.monotonic()


sensor.when_activated = tripped
sensor.when_deactivated = cleared
print(f'GPIO {PIN}, fires {"low" if LOW else "high"}', flush=True)
pause()
