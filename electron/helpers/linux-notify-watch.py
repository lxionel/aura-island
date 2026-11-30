#!/usr/bin/env python3
import json
import sys
import time

import dbus
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib


def on_message(_bus, message):
    try:
        if message.get_type() != 1:  # DBUS_MESSAGE_TYPE_METHOD_CALL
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
                    payload = {
                        "appName": app_name or "Sistema",
                        "title": summary or app_name or "Notificación",
                        "body": body,
                        "timestamp": int(time.time() * 1000),
                    }
                    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
                    sys.stdout.flush()
    except Exception:
        pass


def main():
    DBusGMainLoop(set_as_default=True)
    bus = dbus.SessionBus()
    dbus_obj = bus.get_object("org.freedesktop.DBus", "/org/freedesktop/DBus")
    monitor = dbus.Interface(dbus_obj, "org.freedesktop.DBus.Monitoring")
    monitor.BecomeMonitor(
        dbus.Array(
            ["type='method_call',interface='org.freedesktop.Notifications',member='Notify'"],
            signature="s",
        ),
        dbus.UInt32(0),
    )
    bus.add_message_filter(on_message)
    loop = GLib.MainLoop()
    loop.run()


if __name__ == "__main__":
    main()
