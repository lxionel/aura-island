using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Management;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Windows.Media.Control;
using Windows.Storage.Streams;

namespace AuraWinMedia
{
    internal static class Program
    {
        private static readonly object StateLock = new object();
        private static readonly object ConsoleLock = new object();
        private static readonly HashSet<GlobalSystemMediaTransportControlsSession> HookedSessions =
            new HashSet<GlobalSystemMediaTransportControlsSession>();
        private static readonly Dictionary<string, string> ArtCache =
            new Dictionary<string, string>();
        private static readonly Queue<string> ArtCacheOrder = new Queue<string>();
        private static readonly HashSet<string> ArtInFlight = new HashSet<string>();

        private static GlobalSystemMediaTransportControlsSessionManager _manager;
        private static Timer _debounceTimer;
        private static int _emitSeq = 0;

        private static string _lastTrackKey = "";
        private static bool _hasHadTrack = false;
        private static DateTimeOffset _trackChangedUtc = DateTimeOffset.MinValue;
        private static string _lastEmittedSig = "";
        private static double _lastEmittedPos = -1.0;
        private static DateTimeOffset _lastEmitUtc = DateTimeOffset.MinValue;
        private static volatile bool _isPlaying = false;
        private static CoreAudioPeakMeter _peakMeter;
        private static WinBrightnessWatcher _brightWatcher;
        private static readonly object VolEmitLock = new object();
        private static readonly object BrightEmitLock = new object();
        private static int _lastVolPct = -1;
        private static int _lastVolMuted = -1;
        private static int _lastBrightPct = -1;
        private static int _lastBatPct = -99;
        private static int _lastBatCharging = -1;

        [StructLayout(LayoutKind.Sequential)]
        private struct SYSTEM_POWER_STATUS
        {
            public byte ACLineStatus;
            public byte BatteryFlag;
            public byte BatteryLifePercent;
            public byte SystemStatusFlag;
            public uint BatteryLifeTime;
            public uint BatteryFullLifeTime;
        }

        [DllImport("kernel32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS lpSystemPowerStatus);

        private static void Main(string[] args)
        {
            try
            {
                Console.OutputEncoding = new UTF8Encoding(false);
                Console.InputEncoding = new UTF8Encoding(false);
            }
            catch { }

            try
            {
                RunAsync().GetAwaiter().GetResult();
            }
            catch (Exception ex)
            {
                WriteLine("ERR " + EscapeJson(ex.Message));
            }
        }

        private static async Task RunAsync()
        {
            _manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync().AsTask();
            if (_manager == null)
            {
                WriteLine("READY EVENTS");
                EmitEmpty();
                return;
            }

            _debounceTimer = new Timer(OnDebounceTick, null, Timeout.Infinite, Timeout.Infinite);

            _manager.CurrentSessionChanged += OnCurrentSessionChanged;
            _manager.SessionsChanged += OnSessionsChanged;
            HookAllSessions();

            // Initialize real-time Core Audio (<1ms callback!), WMI Brightness (<5ms event!), & Power BEFORE READY!
            _peakMeter = new CoreAudioPeakMeter(OnVolumeCallback);
            EmitVolumeIfChanged(true);
            EmitBatteryIfChanged(true);
            _brightWatcher = new WinBrightnessWatcher(OnBrightnessCallback);
            if (_brightWatcher.Start())
            {
                WriteLine("BRIGHT_READY");
                int initBr = _brightWatcher.InitialLevel;
                if (initBr >= 0) OnBrightnessCallback(initBr);
            }
            else
            {
                WriteLine("BRIGHT_UNAVAIL");
            }

            WriteLine("READY EVENTS");
            ScheduleEmit(0);

            // Dedicated blocking stdin thread: 0% CPU idle, <0.5ms wakeup on commands!
            var exitEvent = new ManualResetEventSlim(false);
            var stdinThread = new Thread(delegate ()
            {
                try
                {
                    string line;
                    while ((line = Console.ReadLine()) != null)
                    {
                        string trimmed = line.Trim();
                        if (trimmed.Length == 0) continue;
                        if (trimmed == "quit")
                        {
                            exitEvent.Set();
                            return;
                        }
                        HandleCommandAsync(trimmed);
                    }
                }
                catch { }
                exitEvent.Set();
            });
            stdinThread.IsBackground = true;
            stdinThread.Start();

            // Gentle 4s heartbeat while playing so position drift never builds up
            var heartbeat = new Timer(delegate (object _)
            {
                try
                {
                    var s = PickSession();
                    if (s != null)
                    {
                        var pi = s.GetPlaybackInfo();
                        if (pi != null && pi.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)
                        {
                            ScheduleEmit(0);
                        }
                    }
                }
                catch { }
            }, null, 4000, 4000);

            // Gentle 3s default-audio-device watcher (re-hooks callback automatically on headphone plug/unplug!)
            var sysTimer = new Timer(delegate (object _)
            {
                try
                {
                    var pm = _peakMeter;
                    if (pm != null && pm.CheckDefaultDeviceChanged())
                    {
                        EmitVolumeIfChanged(false);
                    }
                }
                catch { }
            }, null, 3000, 3000);

            var batTimer = new Timer(delegate (object _)
            {
                try
                {
                    EmitBatteryIfChanged(false);
                }
                catch { }
            }, null, 4000, 4000);

            double slowAvg = 0.08;
            double lastSentLvl = -1.0;
            double lastSentBeat = -1.0;
            bool zeroSent = true;
            var meterTimer = new Timer(delegate (object _)
            {
                try
                {
                    if (!_isPlaying)
                    {
                        if (!zeroSent)
                        {
                            zeroSent = true;
                            lastSentLvl = 0.0;
                            lastSentBeat = 0.0;
                            WriteLine("LVL 0 0");
                        }
                        return;
                    }
                    var pm = _peakMeter;
                    if (pm == null) return;
                    float rawPeak = pm.GetPeak();
                    if (rawPeak < 0.004f)
                    {
                        if (!zeroSent)
                        {
                            zeroSent = true;
                            lastSentLvl = 0.0;
                            lastSentBeat = 0.0;
                            WriteLine("LVL 0 0");
                        }
                        return;
                    }
                    zeroSent = false;
                    double pk = Math.Min(1.0, Math.Max(0.0, (double)rawPeak));
                    slowAvg = slowAvg * 0.91 + Math.Max(pk, 0.03) * 0.09;
                    double lvl = Math.Min(1.0, (pk / Math.Max(slowAvg * 1.4, 0.06)) * 0.65 + pk * 0.35);
                    double transient = Math.Max(0.0, (pk - slowAvg * 0.92) / Math.Max(slowAvg * 0.9, 0.05));
                    double beat = Math.Min(1.0, transient * 0.85 + lvl * 0.35);
                    if (Math.Abs(lvl - lastSentLvl) >= 0.02 || Math.Abs(beat - lastSentBeat) >= 0.025)
                    {
                        lastSentLvl = lvl;
                        lastSentBeat = beat;
                        WriteLine(
                            "LVL " +
                            lvl.ToString("0.###", CultureInfo.InvariantCulture) + " " +
                            beat.ToString("0.###", CultureInfo.InvariantCulture));
                    }
                }
                catch { }
            }, null, 45, 45);

            exitEvent.Wait();
            meterTimer.Dispose();
            sysTimer.Dispose();
            batTimer.Dispose();
            if (_brightWatcher != null)
            {
                _brightWatcher.Dispose();
                _brightWatcher = null;
            }
            if (_peakMeter != null)
            {
                _peakMeter.Dispose();
                _peakMeter = null;
            }
            heartbeat.Dispose();
            if (_debounceTimer != null) _debounceTimer.Dispose();
        }

        private static void OnVolumeCallback(int pct, bool muted)
        {
            int mInt = muted ? 1 : 0;
            lock (VolEmitLock)
            {
                if (pct == _lastVolPct && mInt == _lastVolMuted) return;
                _lastVolPct = pct;
                _lastVolMuted = mInt;
            }
            WriteLine("VOL " + pct.ToString(CultureInfo.InvariantCulture) + " " + mInt.ToString(CultureInfo.InvariantCulture));
        }

        private static void OnBrightnessCallback(int pct)
        {
            int clamped = Math.Max(0, Math.Min(100, pct));
            lock (BrightEmitLock)
            {
                if (clamped == _lastBrightPct) return;
                _lastBrightPct = clamped;
            }
            WriteLine("BRIGHT " + clamped.ToString(CultureInfo.InvariantCulture));
        }

        private static void EmitVolumeIfChanged(bool force)
        {
            var pm = _peakMeter;
            if (pm == null) return;
            int pct;
            bool muted;
            if (!pm.TryGetVolume(out pct, out muted)) return;
            int mInt = muted ? 1 : 0;
            bool shouldEmit = false;
            lock (VolEmitLock)
            {
                if (force || pct != _lastVolPct || mInt != _lastVolMuted)
                {
                    _lastVolPct = pct;
                    _lastVolMuted = mInt;
                    shouldEmit = true;
                }
            }
            if (shouldEmit)
            {
                WriteLine("VOL " + pct.ToString(CultureInfo.InvariantCulture) + " " + mInt.ToString(CultureInfo.InvariantCulture));
            }
        }

        private static void EmitBatteryIfChanged(bool force)
        {
            SYSTEM_POWER_STATUS sps;
            if (!GetSystemPowerStatus(out sps)) return;
            bool noBattery = ((sps.BatteryFlag & 128) != 0) || sps.BatteryLifePercent > 100;
            int pct = noBattery ? -1 : (int)sps.BatteryLifePercent;
            int charging = (sps.ACLineStatus == 1) ? 1 : 0;
            if (force || pct != _lastBatPct || charging != _lastBatCharging)
            {
                _lastBatPct = pct;
                _lastBatCharging = charging;
                WriteLine("BAT " + pct.ToString(CultureInfo.InvariantCulture) + " " + charging.ToString(CultureInfo.InvariantCulture));
            }
        }

        private static void OnCurrentSessionChanged(
            GlobalSystemMediaTransportControlsSessionManager sender,
            CurrentSessionChangedEventArgs args)
        {
            HookAllSessions();
            ScheduleEmit(25);
        }

        private static void OnSessionsChanged(
            GlobalSystemMediaTransportControlsSessionManager sender,
            SessionsChangedEventArgs args)
        {
            HookAllSessions();
            ScheduleEmit(25);
        }

        private static void HookAllSessions()
        {
            if (_manager == null) return;
            try
            {
                var sessions = _manager.GetSessions();
                var currentSet = new HashSet<GlobalSystemMediaTransportControlsSession>();
                if (sessions != null)
                {
                    for (int i = 0; i < sessions.Count; i++)
                    {
                        var s = sessions[i];
                        if (s != null) currentSet.Add(s);
                    }
                }

                lock (StateLock)
                {
                    var toRemove = new List<GlobalSystemMediaTransportControlsSession>();
                    foreach (var old in HookedSessions)
                    {
                        if (!currentSet.Contains(old)) toRemove.Add(old);
                    }
                    for (int i = 0; i < toRemove.Count; i++)
                    {
                        var old = toRemove[i];
                        try
                        {
                            old.MediaPropertiesChanged -= OnMediaPropsChanged;
                            old.PlaybackInfoChanged -= OnPlaybackChanged;
                            old.TimelinePropertiesChanged -= OnTimelineChanged;
                        }
                        catch { }
                        HookedSessions.Remove(old);
                    }

                    foreach (var s in currentSet)
                    {
                        if (!HookedSessions.Contains(s))
                        {
                            try
                            {
                                s.MediaPropertiesChanged += OnMediaPropsChanged;
                                s.PlaybackInfoChanged += OnPlaybackChanged;
                                s.TimelinePropertiesChanged += OnTimelineChanged;
                                HookedSessions.Add(s);
                            }
                            catch { }
                        }
                    }
                }
            }
            catch { }
        }

        private static void OnMediaPropsChanged(GlobalSystemMediaTransportControlsSession sender, MediaPropertiesChangedEventArgs args)
        {
            ScheduleEmit(25);
        }

        private static void OnPlaybackChanged(GlobalSystemMediaTransportControlsSession sender, PlaybackInfoChangedEventArgs args)
        {
            ScheduleEmit(20);
        }

        private static void OnTimelineChanged(GlobalSystemMediaTransportControlsSession sender, TimelinePropertiesChangedEventArgs args)
        {
            ScheduleEmit(20);
        }

        private static void ScheduleEmit(int delayMs)
        {
            if (_debounceTimer == null) return;
            try
            {
                _debounceTimer.Change(delayMs, Timeout.Infinite);
            }
            catch { }
        }

        private static void OnDebounceTick(object state)
        {
            Task.Run(delegate () { return EmitLatestAsync(false); });
        }

        private static GlobalSystemMediaTransportControlsSession PickSession()
        {
            if (_manager == null) return null;
            GlobalSystemMediaTransportControlsSession current = null;
            try { current = _manager.GetCurrentSession(); } catch { }

            if (current != null)
            {
                try
                {
                    var pi = current.GetPlaybackInfo();
                    if (pi != null && pi.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)
                    {
                        return current;
                    }
                }
                catch { }
            }

            try
            {
                var sessions = _manager.GetSessions();
                if (sessions != null)
                {
                    for (int i = 0; i < sessions.Count; i++)
                    {
                        var s = sessions[i];
                        if (s == null) continue;
                        try
                        {
                            var pi = s.GetPlaybackInfo();
                            if (pi != null && pi.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)
                            {
                                return s;
                            }
                        }
                        catch { }
                    }
                    if (current == null && sessions.Count > 0)
                    {
                        return sessions[0];
                    }
                }
            }
            catch { }

            return current;
        }

        private static async void HandleCommandAsync(string line)
        {
            try
            {
                string[] parts = line.Split(new char[] { ' ' }, 2, StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length == 0) return;
                string cmd = parts[0];

                if (cmd == "state")
                {
                    await EmitLatestAsync(true);
                    return;
                }
                if (cmd == "vol" && parts.Length > 1)
                {
                    int targetPct;
                    var pm = _peakMeter;
                    if (pm != null && int.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out targetPct))
                    {
                        bool muted;
                        if (pm.TrySetVolume(targetPct, out muted))
                        {
                            int clamped = Math.Max(0, Math.Min(100, targetPct));
                            OnVolumeCallback(clamped, muted);
                        }
                    }
                    return;
                }
                if (cmd == "mute")
                {
                    var pm = _peakMeter;
                    if (pm != null)
                    {
                        int pct;
                        bool muted;
                        if (pm.TryToggleMute(out pct, out muted))
                        {
                            OnVolumeCallback(pct, muted);
                        }
                    }
                    return;
                }
                if (cmd == "bright" && parts.Length > 1)
                {
                    int targetBr;
                    var bw = _brightWatcher;
                    if (bw != null && int.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out targetBr))
                    {
                        int clamped = Math.Max(5, Math.Min(100, targetBr));
                        lock (BrightEmitLock)
                        {
                            _lastBrightPct = clamped;
                        }
                        bw.SetBrightness(clamped);
                    }
                    return;
                }

                var session = PickSession();
                if (session == null) return;

                if (cmd == "play-pause")
                {
                    await session.TryTogglePlayPauseAsync().AsTask();
                    ScheduleEmit(220);
                }
                else if (cmd == "next")
                {
                    await session.TrySkipNextAsync().AsTask();
                    ScheduleEmit(240);
                }
                else if (cmd == "previous")
                {
                    await session.TrySkipPreviousAsync().AsTask();
                    ScheduleEmit(240);
                }
                else if (cmd == "seek" && parts.Length > 1)
                {
                    double sec;
                    if (double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out sec))
                    {
                        long ticks = (long)(Math.Max(0.0, sec) * 10000000.0);
                        await session.TryChangePlaybackPositionAsync(ticks).AsTask();
                        ScheduleEmit(120);
                    }
                }
            }
            catch { }
        }

        private static async Task EmitLatestAsync(bool force)
        {
            int mySeq = Interlocked.Increment(ref _emitSeq);
            try
            {
                var session = PickSession();
                if (session == null)
                {
                    if (mySeq != Volatile.Read(ref _emitSeq)) return;
                    lock (StateLock)
                    {
                        if (!force && _lastEmittedSig == "EMPTY") return;
                        _lastTrackKey = "";
                        _lastEmittedSig = "EMPTY";
                        _lastEmittedPos = 0;
                        _lastEmitUtc = DateTimeOffset.UtcNow;
                    }
                    EmitEmpty();
                    return;
                }

                var pbInfo = session.GetPlaybackInfo();
                var timeline = session.GetTimelineProperties();
                var mp = await session.TryGetMediaPropertiesAsync().AsTask();

                // Discard out-of-order stale read if a newer event already fired!
                if (mySeq != Volatile.Read(ref _emitSeq)) return;

                string status = "Stopped";
                bool canNext = false;
                bool canPrev = false;
                if (pbInfo != null)
                {
                    if (pbInfo.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)
                        status = "Playing";
                    else if (pbInfo.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused)
                        status = "Paused";
                    if (pbInfo.Controls != null)
                    {
                        canNext = pbInfo.Controls.IsNextEnabled;
                        canPrev = pbInfo.Controls.IsPreviousEnabled;
                    }
                }

                string sid = "";
                try { sid = session.SourceAppUserModelId ?? ""; } catch { }
                string player = sid;
                int bang = sid.IndexOf('!');
                if (bang > 0) player = sid.Substring(0, bang);

                string title = (mp != null && mp.Title != null) ? mp.Title : "";
                string artist = (mp != null && mp.Artist != null) ? mp.Artist : "";
                string album = (mp != null && mp.AlbumTitle != null) ? mp.AlbumTitle : "";
                string trackKey = sid + "|" + title + "|" + artist + "|" + album;

                DateTimeOffset nowUtc = DateTimeOffset.UtcNow;
                bool trackChanged = false;
                bool switchedFromPrevTrack = false;
                double prevPosBeforeSwitch = -1.0;
                DateTimeOffset changedUtc;
                string artUrl = "";
                bool shouldFetchArt = false;

                lock (StateLock)
                {
                    if (trackKey != _lastTrackKey)
                    {
                        switchedFromPrevTrack = _hasHadTrack && title.Length > 0;
                        prevPosBeforeSwitch = _lastEmittedPos;
                        _lastTrackKey = trackKey;
                        if (title.Length > 0) _hasHadTrack = true;
                        _trackChangedUtc = nowUtc;
                        trackChanged = true;
                    }
                    changedUtc = _trackChangedUtc;

                    if (title.Length > 0)
                    {
                        if (!ArtCache.TryGetValue(trackKey, out artUrl))
                        {
                            artUrl = "";
                            if (mp != null && mp.Thumbnail != null && !ArtInFlight.Contains(trackKey))
                            {
                                ArtInFlight.Add(trackKey);
                                shouldFetchArt = true;
                            }
                        }
                    }
                }

                double durSec = 0.0;
                double posSec = 0.0;
                if (timeline != null)
                {
                    durSec = Math.Max(0.0, timeline.EndTime.TotalSeconds);
                    posSec = Math.Max(0.0, timeline.Position.TotalSeconds);
                    DateTimeOffset lu = timeline.LastUpdatedTime;
                    if (lu.Year >= 2020)
                    {
                        bool inSwitchWindow = _hasHadTrack && (nowUtc - changedUtc).TotalSeconds < 2.5;
                        bool staleTimestamp = inSwitchWindow && lu < changedUtc.AddSeconds(-0.8);
                        bool inheritedPrevPos =
                            switchedFromPrevTrack &&
                            prevPosBeforeSwitch > 5.0 &&
                            Math.Abs(posSec - prevPosBeforeSwitch) < 2.5;

                        if (staleTimestamp || inheritedPrevPos)
                        {
                            posSec = 0.0;
                        }
                        else if (status == "Playing")
                        {
                            double elapsed = (nowUtc - lu).TotalSeconds;
                            if (elapsed > 0.0 && elapsed < 3600.0)
                            {
                                posSec += elapsed;
                            }
                        }
                    }
                    else if (switchedFromPrevTrack && prevPosBeforeSwitch > 5.0 && Math.Abs(posSec - prevPosBeforeSwitch) < 2.5)
                    {
                        posSec = 0.0;
                    }
                    if (durSec > 0.0 && posSec > durSec) posSec = durSec;
                }

                bool active = title.Length > 0 || status != "Stopped";
                string sig = active + "|" + status + "|" + title + "|" + artist + "|" + album + "|" + artUrl.Length + "|" + Math.Round(durSec);

                bool shouldEmit = force || trackChanged;
                lock (StateLock)
                {
                    double sinceEmitMs = (nowUtc - _lastEmitUtc).TotalMilliseconds;
                    double expectedPos = (status == "Playing" && _lastEmittedPos >= 0)
                        ? _lastEmittedPos + (sinceEmitMs / 1000.0)
                        : _lastEmittedPos;
                    bool posJumped = _lastEmittedPos >= 0 && Math.Abs(posSec - expectedPos) > 1.0;

                    if (!shouldEmit && (sig != _lastEmittedSig || posJumped || sinceEmitMs >= 3800.0))
                    {
                        shouldEmit = true;
                    }
                    if (shouldEmit)
                    {
                        _lastEmittedSig = sig;
                        _lastEmittedPos = posSec;
                        _lastEmitUtc = nowUtc;
                    }
                }

                if (shouldEmit)
                {
                    _isPlaying = (status == "Playing");
                    EmitState(active, player, title, artist, album, artUrl, status, posSec, durSec, canNext, canPrev);
                }
                else
                {
                    _isPlaying = (status == "Playing");
                }

                // Read cover art on background thread so track change + lyrics start in <5ms!
                if (shouldFetchArt && mp != null && mp.Thumbnail != null)
                {
                    var thumbRef = mp.Thumbnail;
                    string capturedKey = trackKey;
                    Task.Run(delegate () { return FetchAndEmitArtAsync(capturedKey, thumbRef); });
                }
            }
            catch { }
        }

        private static async Task FetchAndEmitArtAsync(string trackKey, IRandomAccessStreamReference thumbRef)
        {
            string dataUrl = "";
            bool stillCurrent = false;
            try
            {
                using (var stream = await thumbRef.OpenReadAsync().AsTask())
                {
                    if (stream != null)
                    {
                        byte[] bytes = null;
                        using (var netStream = stream.AsStreamForRead())
                        using (var ms = new MemoryStream())
                        {
                            await netStream.CopyToAsync(ms);
                            bytes = ms.ToArray();
                        }
                        if (bytes != null && bytes.Length > 0 && bytes.Length < 5000000)
                        {
                            dataUrl = CompressArtBytes(bytes);
                        }
                    }
                }
            }
            catch { }
            finally
            {
                lock (StateLock)
                {
                    ArtInFlight.Remove(trackKey);
                    if (dataUrl.Length > 0)
                    {
                        if (!ArtCache.ContainsKey(trackKey))
                        {
                            if (ArtCacheOrder.Count >= 12)
                            {
                                string oldest = ArtCacheOrder.Dequeue();
                                ArtCache.Remove(oldest);
                            }
                            ArtCacheOrder.Enqueue(trackKey);
                        }
                        ArtCache[trackKey] = dataUrl;
                        stillCurrent = (_lastTrackKey == trackKey);
                    }
                }
            }
            if (stillCurrent)
            {
                await EmitLatestAsync(true);
            }
        }

        private static string GetMime(byte[] b)
        {
            if (b != null && b.Length >= 12)
            {
                if (b[0] == 0xFF && b[1] == 0xD8) return "image/jpeg";
                if (b[0] == 0x89 && b[1] == 0x50) return "image/png";
                if (b[0] == 0x47 && b[1] == 0x49) return "image/gif";
                if (b[0] == 0x52 && b[1] == 0x49 && b[8] == 0x57) return "image/webp";
            }
            return "image/jpeg";
        }

        private static string CompressArtBytes(byte[] bytes)
        {
            string mime = GetMime(bytes);
            if (bytes.Length <= 60000)
            {
                return "data:" + mime + ";base64," + Convert.ToBase64String(bytes);
            }
            try
            {
                using (var inMs = new MemoryStream(bytes))
                using (var img = Image.FromStream(inMs))
                {
                    double ratio = Math.Min(192.0 / img.Width, 192.0 / img.Height);
                    if (ratio > 1.0) ratio = 1.0;
                    int w = Math.Max(1, (int)Math.Round(img.Width * ratio));
                    int h = Math.Max(1, (int)Math.Round(img.Height * ratio));
                    using (var bmp = new Bitmap(w, h))
                    using (var g = Graphics.FromImage(bmp))
                    using (var outMs = new MemoryStream())
                    {
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g.DrawImage(img, 0, 0, w, h);
                        bmp.Save(outMs, ImageFormat.Jpeg);
                        byte[] small = outMs.ToArray();
                        if (small.Length > 0)
                        {
                            return "data:image/jpeg;base64," + Convert.ToBase64String(small);
                        }
                    }
                }
            }
            catch { }
            return "data:" + mime + ";base64," + Convert.ToBase64String(bytes);
        }

        private static void EmitEmpty()
        {
            _isPlaying = false;
            EmitState(false, "", "", "", "", "", "Stopped", 0.0, 0.0, false, false);
        }

        private static void EmitState(
            bool active,
            string player,
            string title,
            string artist,
            string album,
            string artUrl,
            string status,
            double positionSec,
            double durationSec,
            bool canGoNext,
            bool canGoPrevious)
        {
            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var sb = new StringBuilder(256 + artUrl.Length);
            sb.Append("EVT {");
            sb.Append("\"active\":").Append(active ? "true" : "false").Append(',');
            sb.Append("\"player\":\"").Append(EscapeJson(player)).Append("\",");
            sb.Append("\"title\":\"").Append(EscapeJson(title)).Append("\",");
            sb.Append("\"artist\":\"").Append(EscapeJson(artist)).Append("\",");
            sb.Append("\"album\":\"").Append(EscapeJson(album)).Append("\",");
            sb.Append("\"artUrl\":\"").Append(EscapeJson(artUrl)).Append("\",");
            sb.Append("\"status\":\"").Append(EscapeJson(status)).Append("\",");
            sb.Append("\"positionSec\":").Append(Math.Round(positionSec, 2).ToString(CultureInfo.InvariantCulture)).Append(',');
            sb.Append("\"durationSec\":").Append(Math.Round(durationSec, 2).ToString(CultureInfo.InvariantCulture)).Append(',');
            sb.Append("\"canGoNext\":").Append(canGoNext ? "true" : "false").Append(',');
            sb.Append("\"canGoPrevious\":").Append(canGoPrevious ? "true" : "false").Append(',');
            sb.Append("\"updatedAt\":").Append(nowMs.ToString(CultureInfo.InvariantCulture));
            sb.Append('}');
            WriteLine(sb.ToString());
        }

        private static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            var sb = new StringBuilder(s.Length + 8);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                switch (c)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20)
                        {
                            sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        }
                        else
                        {
                            sb.Append(c);
                        }
                        break;
                }
            }
            return sb.ToString();
        }

        private static void WriteLine(string line)
        {
            lock (ConsoleLock)
            {
                Console.Out.WriteLine(line);
                Console.Out.Flush();
            }
        }
    }

    internal sealed class WinBrightnessWatcher : IDisposable
    {
        private readonly Action<int> _onChange;
        private readonly object _lock = new object();
        private ManagementScope _scope;
        private ManagementEventWatcher _watcher;
        private bool _available = false;
        private int _initialLevel = -1;

        public int InitialLevel
        {
            get { return _initialLevel; }
        }

        public WinBrightnessWatcher(Action<int> onChange)
        {
            _onChange = onChange;
        }

        public bool Start()
        {
            lock (_lock)
            {
                try
                {
                    _scope = new ManagementScope(@"\\.\root\WMI");
                    _scope.Connect();

                    bool found = false;
                    int cur = -1;
                    using (var searcher = new ManagementObjectSearcher(_scope, new ObjectQuery("SELECT CurrentBrightness FROM WmiMonitorBrightness")))
                    using (var results = searcher.Get())
                    {
                        foreach (ManagementObject mo in results)
                        {
                            try
                            {
                                object val = mo["CurrentBrightness"];
                                if (val != null)
                                {
                                    cur = Math.Max(0, Math.Min(100, Convert.ToInt32(val, CultureInfo.InvariantCulture)));
                                    found = true;
                                }
                            }
                            finally
                            {
                                mo.Dispose();
                            }
                            if (found) break;
                        }
                    }

                    if (!found)
                    {
                        _available = false;
                        return false;
                    }

                    _initialLevel = cur;
                    _available = true;

                    try
                    {
                        _watcher = new ManagementEventWatcher(_scope, new EventQuery("SELECT * FROM WmiMonitorBrightnessEvent"));
                        _watcher.EventArrived += OnBrightnessEvent;
                        _watcher.Start();
                    }
                    catch
                    {
                        // Even if event subscription fails, SetBrightness still works natively
                        if (_watcher != null)
                        {
                            try { _watcher.Dispose(); } catch { }
                            _watcher = null;
                        }
                    }
                    return true;
                }
                catch
                {
                    _available = false;
                    return false;
                }
            }
        }

        private void OnBrightnessEvent(object sender, EventArrivedEventArgs e)
        {
            try
            {
                if (e == null || e.NewEvent == null) return;
                PropertyData prop = e.NewEvent.Properties["Brightness"];
                if (prop != null && prop.Value != null)
                {
                    int pct = Math.Max(0, Math.Min(100, Convert.ToInt32(prop.Value, CultureInfo.InvariantCulture)));
                    if (_onChange != null) _onChange(pct);
                }
            }
            catch { }
        }

        public void SetBrightness(int pct)
        {
            if (!_available) return;
            lock (_lock)
            {
                try
                {
                    if (_scope == null) return;
                    byte target = (byte)Math.Max(5, Math.Min(100, pct));
                    using (var searcher = new ManagementObjectSearcher(_scope, new ObjectQuery("SELECT * FROM WmiMonitorBrightnessMethods")))
                    using (var results = searcher.Get())
                    {
                        foreach (ManagementObject mo in results)
                        {
                            try
                            {
                                mo.InvokeMethod("WmiSetBrightness", new object[] { (uint)0, target });
                            }
                            finally
                            {
                                mo.Dispose();
                            }
                            break;
                        }
                    }
                }
                catch { }
            }
        }

        public void Dispose()
        {
            lock (_lock)
            {
                _available = false;
                if (_watcher != null)
                {
                    try { _watcher.EventArrived -= OnBrightnessEvent; } catch { }
                    try { _watcher.Stop(); } catch { }
                    try { _watcher.Dispose(); } catch { }
                    _watcher = null;
                }
                _scope = null;
            }
        }
    }

    internal sealed class CoreAudioPeakMeter : IDisposable
    {
        private readonly object _lock = new object();
        private readonly Action<int, bool> _onVolumeChanged;
        private IMMDeviceEnumerator _enumerator;
        private IMMDevice _device;
        private string _deviceId;
        private IAudioMeterInformation _meter;
        private IAudioEndpointVolume _endpointVol;
        private VolumeNotifyCallback _volCb;

        public CoreAudioPeakMeter(Action<int, bool> onVolumeChanged)
        {
            _onVolumeChanged = onVolumeChanged;
            lock (_lock)
            {
                try { Acquire(); } catch { }
            }
        }

        private void EnsureAcquired()
        {
            if (_device == null)
            {
                Acquire();
            }
        }

        public bool CheckDefaultDeviceChanged()
        {
            lock (_lock)
            {
                try
                {
                    if (_enumerator == null)
                    {
                        _enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
                    }
                    IMMDevice dev = null;
                    int hr = _enumerator.GetDefaultAudioEndpoint(0, 1, out dev);
                    if (hr != 0 || dev == null)
                    {
                        if (_device != null)
                        {
                            ReleaseDevice();
                            return true;
                        }
                        return false;
                    }
                    string id = null;
                    try
                    {
                        dev.GetId(out id);
                    }
                    finally
                    {
                        try { Marshal.ReleaseComObject(dev); } catch { }
                    }
                    if (_device == null || id != _deviceId)
                    {
                        Acquire();
                        return true;
                    }
                    return false;
                }
                catch
                {
                    return false;
                }
            }
        }

        public float GetPeak()
        {
            lock (_lock)
            {
                try
                {
                    EnsureAcquired();
                    if (_meter == null) return 0f;
                    float peak = 0f;
                    int hr = _meter.GetPeakValue(out peak);
                    if (hr != 0)
                    {
                        ReleaseDevice();
                        return 0f;
                    }
                    return peak;
                }
                catch
                {
                    ReleaseDevice();
                    return 0f;
                }
            }
        }

        public bool TryGetVolume(out int pct, out bool muted)
        {
            pct = 50;
            muted = false;
            lock (_lock)
            {
                try
                {
                    EnsureAcquired();
                    if (_endpointVol == null) return false;
                    float scalar = 0f;
                    bool isMuted = false;
                    int hr1 = _endpointVol.GetMasterVolumeLevelScalar(out scalar);
                    int hr2 = _endpointVol.GetMute(out isMuted);
                    if (hr1 != 0 || hr2 != 0)
                    {
                        ReleaseDevice();
                        return false;
                    }
                    pct = Math.Max(0, Math.Min(100, (int)Math.Round(scalar * 100.0)));
                    muted = isMuted;
                    return true;
                }
                catch
                {
                    ReleaseDevice();
                    return false;
                }
            }
        }

        public bool TrySetVolume(int pct, out bool muted)
        {
            muted = false;
            lock (_lock)
            {
                try
                {
                    EnsureAcquired();
                    if (_endpointVol == null) return false;
                    int clamped = Math.Max(0, Math.Min(100, pct));
                    Guid ctx = Guid.Empty;
                    if (clamped > 0)
                    {
                        bool curMuted = false;
                        if (_endpointVol.GetMute(out curMuted) == 0 && curMuted)
                        {
                            _endpointVol.SetMute(false, ref ctx);
                        }
                        muted = false;
                    }
                    else
                    {
                        bool curMuted = false;
                        if (_endpointVol.GetMute(out curMuted) == 0)
                        {
                            muted = curMuted;
                        }
                    }
                    int hr = _endpointVol.SetMasterVolumeLevelScalar((float)(clamped / 100.0), ref ctx);
                    if (hr != 0)
                    {
                        ReleaseDevice();
                        return false;
                    }
                    return true;
                }
                catch
                {
                    ReleaseDevice();
                    return false;
                }
            }
        }

        public bool TryToggleMute(out int pct, out bool muted)
        {
            pct = 50;
            muted = false;
            lock (_lock)
            {
                try
                {
                    EnsureAcquired();
                    if (_endpointVol == null) return false;
                    bool curMuted = false;
                    float scalar = 0f;
                    int hr1 = _endpointVol.GetMute(out curMuted);
                    int hr2 = _endpointVol.GetMasterVolumeLevelScalar(out scalar);
                    if (hr1 != 0 || hr2 != 0)
                    {
                        ReleaseDevice();
                        return false;
                    }
                    bool nextMuted = !curMuted;
                    Guid ctx = Guid.Empty;
                    int hr3 = _endpointVol.SetMute(nextMuted, ref ctx);
                    if (hr3 != 0)
                    {
                        ReleaseDevice();
                        return false;
                    }
                    pct = Math.Max(0, Math.Min(100, (int)Math.Round(scalar * 100.0)));
                    muted = nextMuted;
                    return true;
                }
                catch
                {
                    ReleaseDevice();
                    return false;
                }
            }
        }

        private void Acquire()
        {
            ReleaseDevice();
            if (_enumerator == null)
            {
                _enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
            }
            IMMDevice dev = null;
            int hr = _enumerator.GetDefaultAudioEndpoint(0, 1, out dev);
            if (hr != 0 || dev == null) return;
            _device = dev;
            string devId = null;
            try { _device.GetId(out devId); } catch { }
            _deviceId = devId;

            Guid meterIid = typeof(IAudioMeterInformation).GUID;
            object meterObj = null;
            hr = _device.Activate(ref meterIid, 0x17u, IntPtr.Zero, out meterObj);
            if (hr == 0 && meterObj != null)
            {
                _meter = (IAudioMeterInformation)meterObj;
            }

            Guid volIid = typeof(IAudioEndpointVolume).GUID;
            object volObj = null;
            hr = _device.Activate(ref volIid, 0x17u, IntPtr.Zero, out volObj);
            if (hr == 0 && volObj != null)
            {
                _endpointVol = (IAudioEndpointVolume)volObj;
                if (_onVolumeChanged != null)
                {
                    try
                    {
                        _volCb = new VolumeNotifyCallback(_onVolumeChanged);
                        _endpointVol.RegisterControlChangeNotify(_volCb);
                    }
                    catch
                    {
                        _volCb = null;
                    }
                }
            }
        }

        private void ReleaseDevice()
        {
            if (_endpointVol != null)
            {
                if (_volCb != null)
                {
                    try { _endpointVol.UnregisterControlChangeNotify(_volCb); } catch { }
                    _volCb = null;
                }
                try { Marshal.ReleaseComObject(_endpointVol); } catch { }
                _endpointVol = null;
            }
            if (_meter != null)
            {
                try { Marshal.ReleaseComObject(_meter); } catch { }
                _meter = null;
            }
            if (_device != null)
            {
                try { Marshal.ReleaseComObject(_device); } catch { }
                _device = null;
            }
            _deviceId = null;
        }

        public void Dispose()
        {
            lock (_lock)
            {
                ReleaseDevice();
                if (_enumerator != null)
                {
                    try { Marshal.ReleaseComObject(_enumerator); } catch { }
                    _enumerator = null;
                }
            }
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct AUDIO_VOLUME_NOTIFICATION_DATA
        {
            public Guid guidEventContext;
            public int bMuted;
            public float fMasterVolume;
            public uint nChannels;
            public float afChannelVolumes;
        }

        [ComImport]
        [Guid("657804FA-D6AD-4496-8A60-352752AF4F89")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioEndpointVolumeCallback
        {
            [PreserveSig]
            int OnNotify(IntPtr pNotify);
        }

        [ComVisible(true)]
        private sealed class VolumeNotifyCallback : IAudioEndpointVolumeCallback
        {
            private readonly Action<int, bool> _handler;

            public VolumeNotifyCallback(Action<int, bool> handler)
            {
                _handler = handler;
            }

            public int OnNotify(IntPtr pNotify)
            {
                try
                {
                    if (pNotify != IntPtr.Zero && _handler != null)
                    {
                        AUDIO_VOLUME_NOTIFICATION_DATA data =
                            (AUDIO_VOLUME_NOTIFICATION_DATA)Marshal.PtrToStructure(
                                pNotify, typeof(AUDIO_VOLUME_NOTIFICATION_DATA));
                        int pct = Math.Max(0, Math.Min(100, (int)Math.Round(data.fMasterVolume * 100.0)));
                        bool muted = (data.bMuted != 0);
                        _handler(pct, muted);
                    }
                }
                catch { }
                return 0;
            }
        }

        [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
        private class MMDeviceEnumeratorComObject { }

        [ComImport]
        [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDeviceEnumerator
        {
            [PreserveSig]
            int EnumAudioEndpoints(int dataFlow, uint dwStateMask, out IntPtr ppDevices);
            [PreserveSig]
            int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
            [PreserveSig]
            int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
            [PreserveSig]
            int RegisterEndpointNotificationCallback(IntPtr pClient);
            [PreserveSig]
            int UnregisterEndpointNotificationCallback(IntPtr pClient);
        }

        [ComImport]
        [Guid("D666063F-1587-4E43-81F1-B948E807363F")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDevice
        {
            [PreserveSig]
            int Activate(ref Guid iid, uint dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
            [PreserveSig]
            int OpenPropertyStore(uint stgmAccess, out IntPtr ppProperties);
            [PreserveSig]
            int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
            [PreserveSig]
            int GetState(out uint pdwState);
        }

        [ComImport]
        [Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioMeterInformation
        {
            [PreserveSig]
            int GetPeakValue(out float pfPeak);
            [PreserveSig]
            int GetMeteringChannelCount(out uint pnChannelCount);
            [PreserveSig]
            int GetChannelsPeakValues(uint u32ChannelCount, [Out] float[] afPeakValues);
            [PreserveSig]
            int QueryHardwareSupport(out uint pdwHardwareSupportMask);
        }

        [ComImport]
        [Guid("5CDF2C82-841E-4546-9722-0CF74078229A")]
        [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioEndpointVolume
        {
            [PreserveSig]
            int RegisterControlChangeNotify(IAudioEndpointVolumeCallback pNotify);
            [PreserveSig]
            int UnregisterControlChangeNotify(IAudioEndpointVolumeCallback pNotify);
            [PreserveSig]
            int GetChannelCount(out uint pnChannelCount);
            [PreserveSig]
            int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
            [PreserveSig]
            int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
            [PreserveSig]
            int GetMasterVolumeLevel(out float pfLevelDB);
            [PreserveSig]
            int GetMasterVolumeLevelScalar(out float pfLevel);
            [PreserveSig]
            int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
            [PreserveSig]
            int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
            [PreserveSig]
            int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
            [PreserveSig]
            int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
            [PreserveSig]
            int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
            [PreserveSig]
            int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
        }
    }
}
