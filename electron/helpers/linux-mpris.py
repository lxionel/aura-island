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


def run_daemon():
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
