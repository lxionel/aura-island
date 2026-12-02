#!/usr/bin/env python3
"""Ultra-lightweight real-time system audio level + bass beat meter for Linux.
Spawned by Aura Island ONLY while music is playing (0% idle CPU when paused/stopped).
Reads 8kHz mono s16le PCM from @DEFAULT_MONITOR@ via parec and prints:
  LVL <level 0..1> <beat 0..1>
"""
import math
import signal
import struct
import subprocess
import sys

CHUNK_SAMPLES = 320  # 40ms @ 8000Hz (~25 Hz)
CHUNK_BYTES = CHUNK_SAMPLES * 2


def main():
    proc = None

    def cleanup(_sig=None, _frame=None):
        if proc and proc.poll() is None:
            try:
                proc.terminate()
            except Exception:
                pass
        sys.exit(0)

    signal.signal(signal.SIGTERM, cleanup)
    signal.signal(signal.SIGINT, cleanup)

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
    except Exception:
        return

    lp = 0.0  # ~170Hz 1-pole low-pass filter state for real bass/kick detection
    slow_bass = 0.05
    slow_rms = 0.05
    last_lvl = -1.0
    last_beat = -1.0
    silent_sent = False

    fmt = f"<{CHUNK_SAMPLES}h"
    try:
        while True:
            raw = proc.stdout.read(CHUNK_BYTES)
            if not raw or len(raw) < CHUNK_BYTES:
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

            rms = math.sqrt(sum_sq / CHUNK_SAMPLES)
            bass = math.sqrt(bass_sq / CHUNK_SAMPLES)
            pk = peak / 32768.0

            # Adaptive auto-gain so quiet and loud songs both pulse organically
            slow_rms = slow_rms * 0.94 + max(rms, 0.015) * 0.06
            slow_bass = slow_bass * 0.92 + max(bass, 0.012) * 0.08

            if pk < 0.004:
                lvl = 0.0
                beat = 0.0
            else:
                lvl = min(1.0, max(0.0, (rms / max(slow_rms * 1.45, 0.035)) * 0.65 + pk * 0.35))
                bass_punch = max(0.0, (bass - slow_bass * 0.95) / max(slow_bass * 1.1, 0.025))
                beat = min(1.0, max(0.0, bass_punch * 0.85 + lvl * 0.32))

            if lvl == 0.0 and beat == 0.0:
                if not silent_sent:
                    sys.stdout.write("LVL 0 0\n")
                    sys.stdout.flush()
                    silent_sent = True
                    last_lvl = 0.0
                    last_beat = 0.0
                continue

            silent_sent = False
            if abs(lvl - last_lvl) >= 0.02 or abs(beat - last_beat) >= 0.025:
                last_lvl = lvl
                last_beat = beat
                sys.stdout.write(f"LVL {lvl:.3f} {beat:.3f}\n")
                sys.stdout.flush()
    except Exception:
        pass
    finally:
        cleanup()


if __name__ == "__main__":
    main()
