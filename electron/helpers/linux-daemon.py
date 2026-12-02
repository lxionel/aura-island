#!/usr/bin/env python3
"""
Unified ultra-low-RAM Linux helper daemon for Aura Island.
Replaces 5 separate python3 processes (~98 MB RSS) with ONE single process (~26 MB RSS):
  1. MPRIS2 real-time D-Bus events (PropertiesChanged / Seeked / NameOwnerChanged) + media controls
  2. Desktop Notifications D-Bus monitor (private bus on same GLib.MainLoop)
  3. systemd-logind direct hardware brightness (SetBrightness, <2ms, 0% CPU)
  4. X11 ShapeInput click-through region updates (ctypes libX11/libXext, <0.3ms)
  5. On-demand parec system audio level + bass beat meter (ONLY while Playing!)
  6. Kernel PR_SET_PDEATHSIG(SIGTERM) -> guaranteed ZERO orphan processes if parent exits/crashes!
"""
import base64
import ctypes
import gc
import json
import math
import mimetypes
import os
import signal
import socket
import struct
import subprocess
import sys
import threading
import time
import urllib.parse

import dbus

# Guarantee kernel kills this helper the instant Electron parent dies (even on SIGKILL)
try:
    _libc = ctypes.CDLL("libc.so.6")
    _libc.prctl(1, signal.SIGTERM)  # PR_SET_PDEATHSIG = 1
except Exception:
    pass

EMPTY_STATE = {
    "active": False,
    "player": "",
    "title": "",
    "artist": "",
    "album": "",
    "artUrl": "",
    "status": "Stopped",
    "positionSec": 0.0,
    "durationSec": 0.0,
    "canGoNext": False,
    "canGoPrevious": False,
    "updatedAt": int(time.time() * 1000),
}

PREFERRED_PLAYERS = {
    "spotify",
    "vlc",
    "rhythmbox",
    "amberol",
    "lollypop",
    "elisa",
    "clementine",
    "strawberry",
    "audacious",
    "mpv",
}

LOCAL_ART_CACHE = {}
OUT_LOCK = threading.Lock()


def emit_line(text: str):
    with OUT_LOCK:
        try:
            sys.stdout.write(text + "\n")
            sys.stdout.flush()
        except Exception:
            pass


def encode_local_art(url: str) -> str:
    if not url or not url.startswith("file://"):
        return url or ""
    cached = LOCAL_ART_CACHE.get(url)
    if cached is not None:
        return cached
    try:
        parsed = urllib.parse.urlparse(url)
        path = urllib.parse.unquote(parsed.path)
        if not os.path.isfile(path) or os.path.getsize(path) > 1_200_000:
            return ""
        mime, _ = mimetypes.guess_type(path)
        if not mime:
            mime = "image/jpeg"
        with open(path, "rb") as f:
            b64 = base64.b64encode(f.read()).decode("ascii")
        encoded = f"data:{mime};base64,{b64}"
        if len(LOCAL_ART_CACHE) >= 6:
            LOCAL_ART_CACHE.pop(next(iter(LOCAL_ART_CACHE)))
        LOCAL_ART_CACHE[url] = encoded
        return encoded
    except Exception:
        return ""


# ---------- 1. MPRIS2 ----------
def get_players(bus):
    dbus_obj = bus.get_object("org.freedesktop.DBus", "/org/freedesktop/DBus")
    names = dbus_obj.ListNames(dbus_interface="org.freedesktop.DBus")
    return [str(n) for n in names if str(n).startswith("org.mpris.MediaPlayer2.")]


def read_player(bus, bus_name: str):
    obj = bus.get_object(bus_name, "/org/mpris/MediaPlayer2")
    props = dbus.Interface(obj, "org.freedesktop.DBus.Properties")
    status = str(props.Get("org.mpris.MediaPlayer2.Player", "PlaybackStatus"))
    meta = props.Get("org.mpris.MediaPlayer2.Player", "Metadata")

    title = str(meta.get("xesam:title", "")) if meta else ""
    raw_artist = meta.get("xesam:artist", []) if meta else []
    if isinstance(raw_artist, (list, tuple, dbus.Array)):
        artist = ", ".join(str(a) for a in raw_artist if str(a).strip())
    else:
        artist = str(raw_artist)
    album = str(meta.get("xesam:album", "")) if meta else ""
    art_url = str(meta.get("mpris:artUrl", "")) if meta else ""
    if art_url.startswith("file://"):
        art_url = encode_local_art(art_url)

    try:
        length_us = float(meta.get("mpris:length", 0)) if meta else 0.0
    except Exception:
        length_us = 0.0
    try:
        pos_us = float(props.Get("org.mpris.MediaPlayer2.Player", "Position"))
    except Exception:
        pos_us = 0.0
    try:
        can_next = bool(props.Get("org.mpris.MediaPlayer2.Player", "CanGoNext"))
    except Exception:
        can_next = True
    try:
        can_prev = bool(props.Get("org.mpris.MediaPlayer2.Player", "CanGoPrevious"))
    except Exception:
        can_prev = True

    track_id = str(meta.get("mpris:trackid", "")) if meta else ""
    short_player = bus_name.replace("org.mpris.MediaPlayer2.", "").split(".")[0].lower()

    return {
        "bus_name": bus_name,
        "track_id": track_id,
        "preferred": short_player in PREFERRED_PLAYERS,
        "state": {
            "active": bool(title or status in ("Playing", "Paused")),
            "player": short_player,
            "title": title or "Sin título",
            "artist": artist or short_player.capitalize(),
            "album": album,
            "artUrl": art_url,
            "status": status if status in ("Playing", "Paused", "Stopped") else "Stopped",
            "positionSec": max(0.0, pos_us / 1_000_000.0),
            "durationSec": max(0.0, length_us / 1_000_000.0),
            "canGoNext": can_next,
            "canGoPrevious": can_prev,
            "updatedAt": int(time.time() * 1000),
        },
    }


def pick_active_player(bus):
    candidates = []
    for name in get_players(bus):
        try:
            candidates.append(read_player(bus, name))
        except Exception:
            continue
    if not candidates:
        return None

    def score(c):
        st = c["state"]
        status_rank = 2 if st["status"] == "Playing" else (1 if st["status"] == "Paused" and st["title"] else 0)
        return (status_rank, 1 if c["preferred"] else 0, 1 if st["title"] else 0)

    candidates.sort(key=score, reverse=True)
    return candidates[0]


def handle_mpris_cmd(bus, cmd: str, arg: str = ""):
    target = pick_active_player(bus)
    if not target:
        return {**EMPTY_STATE, "updatedAt": int(time.time() * 1000)} if cmd == "state" else {"ok": True}
    if cmd == "state":
        return target["state"]

    obj = bus.get_object(target["bus_name"], "/org/mpris/MediaPlayer2")
    player = dbus.Interface(obj, "org.mpris.MediaPlayer2.Player")
    if cmd == "play-pause":
        player.PlayPause()
    elif cmd == "next":
        player.Next()
    elif cmd == "previous":
        player.Previous()
    elif cmd == "seek" and arg:
        sec = float(arg)
        pos_us = dbus.Int64(max(0, int(sec * 1_000_000)))
        if target["track_id"]:
            player.SetPosition(dbus.ObjectPath(target["track_id"]), pos_us)
        else:
            delta = dbus.Int64(int((sec - target["state"]["positionSec"]) * 1_000_000))
            player.Seek(delta)
    return {"ok": True}


# ---------- 2. Backlight (systemd-logind -> PowerDevil fallback) ----------
def init_brightness(session_bus):
    base = "/sys/class/backlight"
    if os.path.isdir(base):
        entries = sorted(os.listdir(base))
        if entries:
            dev = entries[0]
            try:
                with open(os.path.join(base, dev, "max_brightness"), "r") as f:
                    mx = int(f.read().strip())
                if mx > 0:
                    sys_bus = dbus.SystemBus()
                    mgr = dbus.Interface(
                        sys_bus.get_object("org.freedesktop.login1", "/org/freedesktop/login1"),
                        "org.freedesktop.login1.Manager",
                    )
                    sess_path = mgr.GetSession("auto")
                    sess = dbus.Interface(
                        sys_bus.get_object("org.freedesktop.login1", sess_path),
                        "org.freedesktop.login1.Session",
                    )

                    def apply_login1(pct: int):
                        target = max(1, int(round((pct / 100.0) * mx)))
                        sess.SetBrightness("backlight", dev, dbus.UInt32(target))

                    return apply_login1, mx
            except Exception:
                pass
    try:
        obj = session_bus.get_object(
            "org.kde.Solid.PowerManagement",
            "/org/kde/Solid/PowerManagement/Actions/BrightnessControl",
        )
        iface = dbus.Interface(obj, "org.kde.Solid.PowerManagement.Actions.BrightnessControl")
        mx = int(iface.brightnessMax())
        if mx > 0:
            return lambda pct: iface.setBrightnessSilent(int(round((pct / 100.0) * mx))), mx
    except Exception:
        pass
    return None, 0


# ---------- 3. X11 ShapeInput (<0.3ms click-through) ----------
class XRectangle(ctypes.Structure):
    _fields_ = [
        ("x", ctypes.c_short),
        ("y", ctypes.c_short),
        ("width", ctypes.c_ushort),
        ("height", ctypes.c_ushort),
    ]


class X11ShapeWriter:
    def __init__(self):
        self.dpy = None
        self.x11 = None
        self.xext = None

    def _ensure(self):
        if self.dpy:
            return True
        try:
            x11 = ctypes.CDLL("libX11.so.6")
            xext = ctypes.CDLL("libXext.so.6")
            x11.XOpenDisplay.restype = ctypes.c_void_p
            x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
            x11.XFlush.argtypes = [ctypes.c_void_p]
            x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
            xext.XShapeCombineRectangles.argtypes = [
                ctypes.c_void_p,
                ctypes.c_ulong,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
                ctypes.POINTER(XRectangle),
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_int,
            ]
            dpy = x11.XOpenDisplay(None)
            if not dpy:
                return False
            self.x11 = x11
            self.xext = xext
            self.dpy = dpy
            return True
        except Exception:
            return False

    def set_rect(self, xid: int, x: int, y: int, w: int, h: int):
        if not self._ensure():
            return
        try:
            rect = XRectangle(x, y, max(1, w), max(1, h))
            self.xext.XShapeCombineRectangles(
                self.dpy, xid, 2, 0, 0, ctypes.byref(rect), 1, 0, 0
            )
            self.x11.XFlush(self.dpy)
        except Exception:
            pass

    def close(self):
        if self.dpy and self.x11:
            try:
                self.x11.XCloseDisplay(self.dpy)
            except Exception:
                pass
            self.dpy = None


# ---------- 4. On-demand Audio Beat Meter (parec thread, 0% when paused!) ----------
class AudioMeter:
    def __init__(self):
        self._lock = threading.Lock()
        self._stop_evt = threading.Event()
        self._proc = None
        self._thread = None

    def set_active(self, active: bool):
        with self._lock:
            if active:
                if self._thread and self._thread.is_alive():
                    return
                self._stop_evt.clear()
                self._thread = threading.Thread(target=self._run, daemon=True)
                self._thread.start()
            else:
                self._stop_locked()

    def _stop_locked(self):
        self._stop_evt.set()
        if self._proc and self._proc.poll() is None:
            try:
                self._proc.terminate()
            except Exception:
                pass
        self._proc = None

    def stop(self):
        with self._lock:
            self._stop_locked()

    def _run(self):
        chunk_samples = 320  # 40ms @ 8000Hz (~25Hz)
        chunk_bytes = chunk_samples * 2
        fmt = f"<{chunk_samples}h"
        try:
            proc = subprocess.Popen(
                [
                    "parec",
                    "--rate=8000",
                    "--channels=1",
                    "--format=s16le",
                    "--latency-msec=40",
                    "-d",
                    "@DEFAULT_MONITOR@",
                ],
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
            )
            with self._lock:
                self._proc = proc
        except Exception:
            return

        lp = 0.0
        slow_bass = 0.05
        slow_rms = 0.05
        last_lvl = -1.0
        last_beat = -1.0
        silent_sent = False

        try:
            while not self._stop_evt.is_set():
                raw = proc.stdout.read(chunk_bytes)
                if not raw or len(raw) < chunk_bytes:
                    break
                samples = struct.unpack(fmt, raw)
                sum_sq = 0.0
                bass_sq = 0.0
                peak = 0
                for s in samples:
                    a = -s if s < 0 else s
                    if a > peak:
                        peak = a
                    nf = s / 32768.0
                    sum_sq += nf * nf
                    lp += 0.13 * (nf - lp)
                    bass_sq += lp * lp

                rms = math.sqrt(sum_sq / chunk_samples)
                bass = math.sqrt(bass_sq / chunk_samples)
                pk = peak / 32768.0

                slow_rms = slow_rms * 0.94 + max(rms, 0.015) * 0.06
                slow_bass = slow_bass * 0.92 + max(bass, 0.012) * 0.08

                if pk < 0.004:
                    if not silent_sent:
                        emit_line("LVL 0 0")
                        silent_sent = True
                        last_lvl = 0.0
                        last_beat = 0.0
                    continue

                silent_sent = False
                lvl = min(1.0, max(0.0, (rms / max(slow_rms * 1.45, 0.035)) * 0.65 + pk * 0.35))
                bass_punch = max(0.0, (bass - slow_bass * 0.95) / max(slow_bass * 1.1, 0.025))
                beat = min(1.0, max(0.0, bass_punch * 0.85 + lvl * 0.32))

                if abs(lvl - last_lvl) >= 0.02 or abs(beat - last_beat) >= 0.025:
                    last_lvl = lvl
                    last_beat = beat
                    emit_line(f"LVL {lvl:.3f} {beat:.3f}")
        except Exception:
            pass
        finally:
            if proc.poll() is None:
                try:
                    proc.terminate()
                except Exception:
                    pass
            emit_line("LVL 0 0")


# ---------- Main Unified GLib Loop ----------
def main():
    from dbus.mainloop.glib import DBusGMainLoop
    from gi.repository import GLib

    DBusGMainLoop(set_as_default=True)
    bus = dbus.SessionBus()

    # Brightness init
    apply_bright, max_bright = init_brightness(bus)
    if apply_bright and max_bright > 0:
        emit_line(f"BRIGHT_READY {max_bright}")

    # X11 ShapeInput writer
    shape = X11ShapeWriter()

    # Audio beat meter (controlled on-demand via AUDIO 1/0 from Electron)
    audio_meter = AudioMeter()

    # Kernel power_supply uevent socket (replaces separate udevadm monitor -> -8 MB RSS, 0 forks!)
    power_sock = None
    try:
        NETLINK_KOBJECT_UEVENT = 15
        ps = socket.socket(socket.AF_NETLINK, socket.SOCK_DGRAM, NETLINK_KOBJECT_UEVENT)
        ps.setblocking(False)
        ps.bind((0, 1))
        power_sock = ps

        def on_power_uevent(_src, _cond):
            try:
                data = ps.recv(4096)
                if b"SUBSYSTEM=power_supply" in data or b"/power_supply/" in data:
                    emit_line("POWER")
            except BlockingIOError:
                pass
            except Exception:
                return False
            return True

        GLib.io_add_watch(ps.fileno(), GLib.PRIORITY_DEFAULT, GLib.IO_IN, on_power_uevent)
        emit_line("POWER_READY")
    except Exception:
        if power_sock:
            try:
                power_sock.close()
            except Exception:
                pass
            power_sock = None

    # Notifications monitor on a private SessionBus attached to the SAME GLib.MainLoop
    notif_bus = None
    try:
        notif_bus = dbus.SessionBus(private=True)
        dbus_obj = notif_bus.get_object("org.freedesktop.DBus", "/org/freedesktop/DBus")
        monitor = dbus.Interface(dbus_obj, "org.freedesktop.DBus.Monitoring")
        monitor.BecomeMonitor(
            dbus.Array(
                ["type='method_call',interface='org.freedesktop.Notifications',member='Notify'"],
                signature="s",
            ),
            dbus.UInt32(0),
        )

        def on_notif_msg(_b, message):
            try:
                if message.get_type() != 1:
                    return
                if (
                    message.get_interface() == "org.freedesktop.Notifications"
                    and message.get_member() == "Notify"
                ):
                    args = message.get_args_list()
                    if len(args) >= 5:
                        app_name = str(args[0] or "Sistema").strip()
                        summary = str(args[3] or "").strip()
                        body = str(args[4] or "").strip()
                        if summary or body:
                            emit_line(
                                "NOTIF "
                                + json.dumps(
                                    {
                                        "appName": app_name or "Sistema",
                                        "title": summary or app_name or "Notificación",
                                        "body": body,
                                        "timestamp": int(time.time() * 1000),
                                    },
                                    ensure_ascii=False,
                                )
                            )
            except Exception:
                pass

        notif_bus.add_message_filter(on_notif_msg)
        emit_line("NOTIF_READY")
    except Exception:
        notif_bus = None

    # MPRIS2 event signals
    pending = {"src": None}
    last_key = {"v": ""}
    last_track = {"sig": "", "pos": 0.0}

    def push_state():
        pending["src"] = None
        try:
            res = handle_mpris_cmd(bus, "state")
        except Exception:
            res = {**EMPTY_STATE, "updatedAt": int(time.time() * 1000)}
        sig = f"{res.get('title', '')}|{res.get('artist', '')}"
        pos = float(res.get("positionSec", 0.0))
        if sig and last_track["sig"] and sig != last_track["sig"]:
            if last_track["pos"] > 5.0 and abs(pos - last_track["pos"]) < 2.5:
                pos = 0.0
                res["positionSec"] = 0.0
        last_track["sig"] = sig
        last_track["pos"] = pos
        key = "|".join(
            str(res.get(k, "")) for k in ("active", "status", "title", "artist", "artUrl")
        ) + "|" + str(int(pos // 2))
        if key != last_key["v"]:
            last_key["v"] = key
            emit_line("EVT " + json.dumps(res, ensure_ascii=False))
        return False

    def schedule_push(delay_ms=35):
        if pending["src"] is not None:
            GLib.source_remove(pending["src"])
        pending["src"] = GLib.timeout_add(delay_ms, push_state)

    def on_props_changed(iface, _changed, _invalidated, sender=None):
        if iface == "org.mpris.MediaPlayer2.Player":
            schedule_push()

    def on_seeked(*_args, **_kw):
        last_key["v"] = ""
        schedule_push(10)

    def on_name_owner(name, _old, _new):
        if str(name).startswith("org.mpris.MediaPlayer2."):
            schedule_push(120)

    bus.add_signal_receiver(
        on_props_changed,
        signal_name="PropertiesChanged",
        dbus_interface="org.freedesktop.DBus.Properties",
        path="/org/mpris/MediaPlayer2",
        sender_keyword="sender",
    )
    bus.add_signal_receiver(
        on_seeked,
        signal_name="Seeked",
        dbus_interface="org.mpris.MediaPlayer2.Player",
        path="/org/mpris/MediaPlayer2",
    )
    bus.add_signal_receiver(
        on_name_owner,
        signal_name="NameOwnerChanged",
        dbus_interface="org.freedesktop.DBus",
    )

    loop = GLib.MainLoop()
    stdin_fd = sys.stdin.fileno()
    stdin_buf = {"v": b""}

    def handle_line(line: str):
        if not line:
            return
        if line == "quit":
            loop.quit()
            return
        if line.startswith("SHAPE "):
            parts = line.split()
            if len(parts) == 6:
                try:
                    shape.set_rect(
                        int(parts[1]),
                        int(parts[2]),
                        int(parts[3]),
                        int(parts[4]),
                        int(parts[5]),
                    )
                except Exception:
                    pass
            return
        if line.startswith("BRIGHT "):
            if apply_bright:
                try:
                    pct = max(5, min(100, int(float(line[7:].strip()))))
                    apply_bright(pct)
                except Exception:
                    pass
            return
        if line.startswith("AUDIO "):
            audio_meter.set_active(line[6:].strip() == "1")
            return
        parts = line.split(" ", 2)
        req_id = parts[0]
        cmd = parts[1] if len(parts) > 1 else "state"
        arg = parts[2] if len(parts) > 2 else ""
        try:
            res = handle_mpris_cmd(bus, cmd, arg)
        except Exception:
            res = {**EMPTY_STATE, "updatedAt": int(time.time() * 1000)} if cmd == "state" else {"ok": False}
        emit_line(f"RES {req_id} {json.dumps(res, ensure_ascii=False)}")
        if cmd != "state":
            schedule_push(60)

    def on_stdin(_source, condition):
        if condition & (GLib.IO_HUP | GLib.IO_ERR) and not (condition & GLib.IO_IN):
            loop.quit()
            return False
        try:
            chunk = os.read(stdin_fd, 65536)
        except Exception:
            chunk = b""
        if not chunk:
            loop.quit()
            return False
        stdin_buf["v"] += chunk
        *lines, rest = stdin_buf["v"].split(b"\n")
        stdin_buf["v"] = rest
        for raw in lines:
            handle_line(raw.decode("utf-8", "ignore").strip())
        return True

    GLib.io_add_watch(stdin_fd, GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR, on_stdin)
    gc.collect()
    emit_line("READY UNIFIED")
    schedule_push(0)
    try:
        loop.run()
    finally:
        audio_meter.stop()
        shape.close()
        if power_sock:
            try:
                power_sock.close()
            except Exception:
                pass
        if notif_bus:
            try:
                notif_bus.close()
            except Exception:
                pass


if __name__ == "__main__":
    main()
