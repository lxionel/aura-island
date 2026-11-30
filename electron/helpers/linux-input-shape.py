#!/usr/bin/env python3
"""
Persistent ultra-low-latency X11 ShapeInput updater (<0.3 ms per update).
Modifies ONLY ShapeInput (mouse hit-test region), NEVER ShapeBounding (visual pixels)
and NEVER resizes or moves the window — eliminating XWayland resize/position jumps.

Protocol (one line on stdin):
  <xid> <x> <y> <width> <height>
"""
import ctypes
import sys


class XRectangle(ctypes.Structure):
    _fields_ = [
        ("x", ctypes.c_short),
        ("y", ctypes.c_short),
        ("width", ctypes.c_ushort),
        ("height", ctypes.c_ushort),
    ]


def main():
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
        sys.exit(1)

    SHAPE_INPUT = 2
    SHAPE_SET = 0
    UNSORTED = 0

    try:
        for raw in sys.stdin:
            parts = raw.strip().split()
            if len(parts) != 5:
                continue
            try:
                xid = int(parts[0])
                x = int(parts[1])
                y = int(parts[2])
                w = max(1, int(parts[3]))
                h = max(1, int(parts[4]))
                rect = XRectangle(x, y, w, h)
                xext.XShapeCombineRectangles(
                    dpy, xid, SHAPE_INPUT, 0, 0, ctypes.byref(rect), 1, SHAPE_SET, UNSORTED
                )
                x11.XFlush(dpy)
            except Exception:
                continue
    finally:
        x11.XCloseDisplay(dpy)


if __name__ == "__main__":
    main()
