#!/usr/bin/env python3
"""
Persistent low-CPU Linux backlight writer via systemd-logind D-Bus API
(org.freedesktop.login1.Session.SetBrightness).
Writes directly to the hardware backlight without spawning KDE KAuth/Polkit
backlighthelper processes (~2ms, <1% CPU, zero animation stutter).
Falls back to KDE PowerDevil only if login1 is unavailable.
"""
import os
import sys

try:
    import dbus
except Exception:
    sys.exit(1)


def detect_backlight():
    base = "/sys/class/backlight"
    if not os.path.isdir(base):
        return None, 0
    entries = sorted(os.listdir(base))
    if not entries:
        return None, 0
    dev = entries[0]
    try:
        with open(os.path.join(base, dev, "max_brightness"), "r") as f:
            mx = int(f.read().strip())
        if mx > 0:
            return dev, mx
    except Exception:
        pass
    return None, 0


def init_login1():
    dev, mx = detect_backlight()
    if not dev or mx <= 0:
        return None
    bus = dbus.SystemBus()
    mgr = dbus.Interface(
        bus.get_object("org.freedesktop.login1", "/org/freedesktop/login1"),
        "org.freedesktop.login1.Manager",
    )
    sess_path = mgr.GetSession("auto")
    sess = dbus.Interface(
        bus.get_object("org.freedesktop.login1", sess_path),
        "org.freedesktop.login1.Session",
    )

    def apply_pct(pct: int):
        target = max(1, int(round((pct / 100.0) * mx)))
        sess.SetBrightness("backlight", dev, dbus.UInt32(target))

    return apply_pct, mx


def init_powerdevil():
    bus = dbus.SessionBus()
    obj = bus.get_object(
        "org.kde.Solid.PowerManagement",
        "/org/kde/Solid/PowerManagement/Actions/BrightnessControl",
    )
    iface = dbus.Interface(
        obj,
        "org.kde.Solid.PowerManagement.Actions.BrightnessControl",
    )
    mx = int(iface.brightnessMax())
    if mx <= 0:
        return None

    def apply_pct(pct: int):
        target = int(round((pct / 100.0) * mx))
        iface.setBrightnessSilent(target)

    return apply_pct, mx


def main():
    backend = None
    try:
        backend = init_login1()
    except Exception:
        backend = None
    if not backend:
        try:
            backend = init_powerdevil()
        except Exception:
            backend = None
    if not backend:
        sys.exit(1)

    apply_pct, mx = backend
    sys.stdout.write(f"READY {mx}\n")
    sys.stdout.flush()

    for line in sys.stdin:
        text = line.strip()
        if not text:
            continue
        if text == "quit":
            break
        try:
            pct = max(5, min(100, int(float(text))))
            apply_pct(pct)
        except Exception:
            pass


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit(1)
