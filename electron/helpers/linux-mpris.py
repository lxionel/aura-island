#!/usr/bin/env python3
import base64
import json
import mimetypes
import os
import sys
import time
import urllib.parse

import dbus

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

# Dedicated music players take precedence over generic browser tabs when statuses tie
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


def encode_local_art(url: str) -> str:
    if not url or not url.startswith("file://"):
        return url or ""
    cached = LOCAL_ART_CACHE.get(url)
    if cached is not None:
        return cached
    try:
        parsed = urllib.parse.urlparse(url)
        path = urllib.parse.unquote(parsed.path)
        if not os.path.isfile(path) or os.path.getsize(path) > 2_500_000:
            return ""
        mime, _ = mimetypes.guess_type(path)
        if not mime:
            mime = "image/jpeg"
        with open(path, "rb") as f:
            b64 = base64.b64encode(f.read()).decode("ascii")
        encoded = f"data:{mime};base64,{b64}"
        if len(LOCAL_ART_CACHE) > 24:
            LOCAL_ART_CACHE.pop(next(iter(LOCAL_ART_CACHE)))
        LOCAL_ART_CACHE[url] = encoded
        return encoded
    except Exception:
        return ""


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
    players = get_players(bus)
    candidates = []
    for name in players:
        try:
            candidates.append(read_player(bus, name))
        except Exception:
            continue
    if not candidates:
        return None

    # Deterministic priority: Playing > Paused (with title) > other; dedicated music apps > browsers
    def score(c):
        st = c["state"]
        status_rank = 2 if st["status"] == "Playing" else (1 if st["status"] == "Paused" and st["title"] else 0)
        pref_rank = 1 if c["preferred"] else 0
        return (status_rank, pref_rank, 1 if st["title"] else 0)

    candidates.sort(key=score, reverse=True)
    return candidates[0]


def handle_command(bus, cmd: str, arg: str = ""):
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


def emit_line(text: str):
    try:
        sys.stdout.write(text + "\n")
        sys.stdout.flush()
    except Exception:
        pass


def run_event_daemon():
    """Event-driven daemon: pushes 'EVT {json}' instantly on MPRIS PropertiesChanged
    (track change, play/pause, seek) instead of waiting for the 1.8s poll."""
    from dbus.mainloop.glib import DBusGMainLoop
    from gi.repository import GLib

    DBusGMainLoop(set_as_default=True)
    bus = dbus.SessionBus()
    pending = {"src": None}
    last_key = {"v": ""}
    last_track = {"sig": "", "pos": 0.0}

    def push_state():
        pending["src"] = None
        try:
            res = handle_command(bus, "state")
        except Exception:
            res = {**EMPTY_STATE, "updatedAt": int(time.time() * 1000)}
        sig = f"{res.get('title', '')}|{res.get('artist', '')}"
        pos = float(res.get("positionSec", 0.0))
        # Guard against players briefly reporting the PREVIOUS song's position right after track switch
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
        # Coalesce bursts of signals (players emit 3-6 per track change) into one read
        if pending["src"] is not None:
            GLib.source_remove(pending["src"])
        pending["src"] = GLib.timeout_add(delay_ms, push_state)

    def on_props_changed(iface, changed, invalidated, sender=None):
        if iface == "org.mpris.MediaPlayer2.Player":
            schedule_push()

    def on_seeked(*_args, **_kw):
        last_key["v"] = ""
        schedule_push(10)

    def on_name_owner(name, old, new):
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
        parts = line.split(" ", 2)
        req_id = parts[0]
        cmd = parts[1] if len(parts) > 1 else "state"
        arg = parts[2] if len(parts) > 2 else ""
        try:
            res = handle_command(bus, cmd, arg)
        except Exception:
            res = {**EMPTY_STATE, "updatedAt": int(time.time() * 1000)} if cmd == "state" else {"ok": False}
        emit_line(f"{req_id} {json.dumps(res, ensure_ascii=False)}")
        if cmd != "state":
            # Push the new track/status right away after next/prev/play-pause
            schedule_push(60)

    def on_stdin(source, condition):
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
    emit_line("READY EVENTS")
    schedule_push(0)
    loop.run()


def run_daemon():
    try:
        run_event_daemon()
        return
    except ImportError:
        pass  # No python3-gobject: fall back to request/response polling daemon
    bus = dbus.SessionBus()
    sys.stdout.write("READY\n")
    sys.stdout.flush()
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        if line == "quit":
            break
        parts = line.split(" ", 2)
        req_id = parts[0]
        cmd = parts[1] if len(parts) > 1 else "state"
        arg = parts[2] if len(parts) > 2 else ""
        try:
            res = handle_command(bus, cmd, arg)
        except Exception:
            res = {**EMPTY_STATE, "updatedAt": int(time.time() * 1000)} if cmd == "state" else {"ok": False}
        sys.stdout.write(f"{req_id} {json.dumps(res, ensure_ascii=False)}\n")
        sys.stdout.flush()


def main():
    if len(sys.argv) > 1 and sys.argv[1] == "--daemon":
        run_daemon()
        return

    cmd = sys.argv[1] if len(sys.argv) > 1 else "state"
    arg = sys.argv[2] if len(sys.argv) > 2 else ""
    try:
        bus = dbus.SessionBus()
        res = handle_command(bus, cmd, arg)
        if cmd == "state":
            print(json.dumps(res, ensure_ascii=False))
    except Exception:
        if cmd == "state":
            print(json.dumps(EMPTY_STATE))


if __name__ == "__main__":
    main()
