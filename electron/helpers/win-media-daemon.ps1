# Persistent Windows media bridge for Aura Island.
# Loads WinRT ONCE (zero PowerShell re-spawns!), wakes in <1ms on stdin commands,
# extrapolates live SMTC timeline position, and pushes "EVT {json}" immediately on change.
# Commands on stdin: play-pause | next | previous | seek <sec> | state | quit

$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRT($WinRtTask, $ResultType, [int]$TimeoutMs = 2000) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  if (-not $netTask.Wait($TimeoutMs)) { return $null }
  return $netTask.Result
}

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null

function Get-MimeFromBytes([byte[]]$b) {
  if ($b -and $b.Length -ge 12) {
    if ($b[0] -eq 0xFF -and $b[1] -eq 0xD8) { return "image/jpeg" }
    if ($b[0] -eq 0x89 -and $b[1] -eq 0x50) { return "image/png" }
    if ($b[0] -eq 0x47 -and $b[1] -eq 0x49) { return "image/gif" }
    if ($b[0] -eq 0x52 -and $b[1] -eq 0x49 -and $b[8] -eq 0x57) { return "image/webp" }
  }
  return "image/jpeg"
}

function Compress-ArtBytes([byte[]]$bytes) {
  $mime = Get-MimeFromBytes $bytes
  if ($bytes.Length -le 120000) { return "data:$mime;base64," + [Convert]::ToBase64String($bytes) }
  try {
    Add-Type -AssemblyName System.Drawing
    $inMs = New-Object System.IO.MemoryStream(,$bytes)
    $img = [System.Drawing.Image]::FromStream($inMs)
    $ratio = [Math]::Min(256 / [double]$img.Width, 256 / [double]$img.Height)
    if ($ratio -gt 1.0) { $ratio = 1.0 }
    $w = [Math]::Max(1, [int]($img.Width * $ratio)); $h = [Math]::Max(1, [int]($img.Height * $ratio))
    $bmp = New-Object System.Drawing.Bitmap($w, $h)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($img, 0, 0, $w, $h)
    $outMs = New-Object System.IO.MemoryStream
    $bmp.Save($outMs, [System.Drawing.Imaging.ImageFormat]::Jpeg)
    $small = $outMs.ToArray()
    $g.Dispose(); $bmp.Dispose(); $img.Dispose(); $inMs.Dispose(); $outMs.Dispose()
    if ($small.Length -gt 0) { return "data:image/jpeg;base64," + [Convert]::ToBase64String($small) }
  } catch {}
  return "data:$mime;base64," + [Convert]::ToBase64String($bytes)
}

function Read-Thumbnail($thumbRef) {
  if (-not $thumbRef) { return "" }
  try {
    $stream = Await-WinRT ($thumbRef.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType]) 2500
    if (-not $stream) { return "" }
    $bytes = $null
    try {
      $net = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
      $ms = New-Object System.IO.MemoryStream
      $net.CopyTo($ms); $bytes = $ms.ToArray(); $ms.Dispose(); $net.Dispose()
    } catch {
      $size = [uint32]$stream.Size
      if ($size -gt 0 -and $size -lt 5000000) {
        $reader = [Windows.Storage.Streams.DataReader]::new($stream.GetInputStreamAt(0))
        Await-WinRT ($reader.LoadAsync($size)) ([uint32]) | Out-Null
        $bytes = New-Object byte[] $size
        $reader.ReadBytes($bytes); $reader.Dispose()
      }
    }
    try { $stream.Dispose() } catch {}
    if (-not $bytes -or $bytes.Length -eq 0 -or $bytes.Length -gt 5000000) { return "" }
    return Compress-ArtBytes $bytes
  } catch { return "" }
}

$manager = Await-WinRT ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]) 6000

function Pick-Session {
  if (-not $manager) { return $null }
  try {
    foreach ($s in $manager.GetSessions()) {
      $pi = $s.GetPlaybackInfo()
      if ($pi -and [int]$pi.PlaybackStatus -eq 4) { return $s }
    }
  } catch {}
  return $manager.GetCurrentSession()
}

$script:artKey = ""
$script:artUrl = ""
$script:artRetries = 0
$script:propsKey = ""
$script:props = $null
$script:lastPropsFetch = [DateTime]::MinValue
$script:lastDurKey = -1.0

function Get-State([bool]$forceProps) {
  $session = Pick-Session
  if (-not $session) {
    $script:artKey = ""; $script:artUrl = ""; $script:props = $null; $script:lastDurKey = -1.0
    return @{ active = $false; player = ""; title = ""; artist = ""; album = ""; artUrl = ""; status = "Stopped"; positionSec = 0; durationSec = 0; canGoNext = $false; canGoPrevious = $false; updatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() }
  }
  $pbInfo = $session.GetPlaybackInfo()
  $timeline = $session.GetTimelineProperties()
  $statusCode = if ($pbInfo) { [int]$pbInfo.PlaybackStatus } else { 0 }
  $pbStatus = if ($statusCode -eq 4) { "Playing" } elseif ($statusCode -eq 5) { "Paused" } else { "Stopped" }
  $durSec = if ($timeline) { [Math]::Max(0, $timeline.EndTime.TotalSeconds) } else { 0 }
  $durChanged = [Math]::Abs($durSec - $script:lastDurKey) -gt 0.5
  $script:lastDurKey = $durSec

  # Refresh media properties immediately on track/duration/session change, or every 320ms (<2ms in-process!)
  $sid = [string]$session.SourceAppUserModelId
  $now = [DateTime]::UtcNow
  if ($forceProps -or $durChanged -or -not $script:props -or $script:propsKey -ne $sid -or ($now - $script:lastPropsFetch).TotalMilliseconds -ge 320) {
    $p = Await-WinRT ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) 1200
    if ($p) { $script:props = $p; $script:propsKey = $sid; $script:lastPropsFetch = $now }
  }
  $mp = $script:props
  $title = if ($mp) { [string]$mp.Title } else { "" }
  $artist = if ($mp) { [string]$mp.Artist } else { "" }
  $album = if ($mp) { [string]$mp.AlbumTitle } else { "" }

  $trackKey = "$sid|$title|$artist|$album"
  if ($title -and $trackKey -ne $script:artKey) {
    $script:artKey = $trackKey
    $script:artUrl = ""
    $script:artRetries = 0
    if ($mp -and $mp.Thumbnail) { $script:artUrl = Read-Thumbnail $mp.Thumbnail }
  } elseif ($title -and -not $script:artUrl -and $script:artRetries -lt 3 -and $mp -and $mp.Thumbnail) {
    # Some Windows players (e.g. Spotify) attach Thumbnail a few hundred ms after Title
    $script:artRetries++
    $script:artUrl = Read-Thumbnail $mp.Thumbnail
  } elseif (-not $title) {
    $script:artKey = ""; $script:artUrl = ""; $script:artRetries = 0
  }

  # Live position: SMTC refreshes Position only on events, so extrapolate cleanly from LastUpdatedTime
  $posSec = 0
  if ($timeline) {
    $posSec = [Math]::Max(0, $timeline.Position.TotalSeconds)
    if ($pbStatus -eq "Playing") {
      try {
        $elapsed = ([DateTimeOffset]::UtcNow - $timeline.LastUpdatedTime).TotalSeconds
        if ($elapsed -gt 0 -and $elapsed -lt 36000) { $posSec += $elapsed }
      } catch {}
    }
    if ($durSec -gt 0 -and $posSec -gt $durSec) { $posSec = $durSec }
  }

  return @{
    active = [bool]($title -or $pbStatus -ne "Stopped")
    player = ($sid -split '!' | Select-Object -First 1)
    title = $title
    artist = $artist
    album = $album
    artUrl = $script:artUrl
    status = $pbStatus
    positionSec = [Math]::Round($posSec, 2)
    durationSec = [Math]::Round($durSec, 2)
    canGoNext = [bool]($pbInfo -and $pbInfo.Controls.IsNextEnabled)
    canGoPrevious = [bool]($pbInfo -and $pbInfo.Controls.IsPreviousEnabled)
    updatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  }
}

function Emit($obj) {
  [Console]::Out.WriteLine("EVT " + ($obj | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}

function Run-Command([string]$line) {
  $parts = $line.Trim() -split ' ', 2
  $cmd = $parts[0]
  if ($cmd -eq "state") {
    Emit (Get-State $true)
    return
  }
  $session = Pick-Session
  if (-not $session) { return }
  switch ($cmd) {
    "play-pause" { Await-WinRT ($session.TryTogglePlayPauseAsync()) ([bool]) | Out-Null }
    "next" { Await-WinRT ($session.TrySkipNextAsync()) ([bool]) | Out-Null }
    "previous" { Await-WinRT ($session.TrySkipPreviousAsync()) ([bool]) | Out-Null }
    "seek" {
      $sec = 0.0
      if ($parts.Count -gt 1) { [double]::TryParse($parts[1], [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$sec) | Out-Null }
      Await-WinRT ($session.TryChangePlaybackPositionAsync([long]([Math]::Max(0, $sec) * 10000000))) ([bool]) | Out-Null
    }
  }
}

[Console]::Out.WriteLine("READY EVENTS")
[Console]::Out.Flush()

$stdin = [Console]::In
$readTask = $stdin.ReadLineAsync()
$lastKey = ""
$lastPos = -1.0
$lastEmit = [DateTime]::MinValue
$forceUntil = [DateTime]::MinValue

while ($true) {
  # 1) Commands from Aura Island (wakes in <1ms via Wait!)
  if ($readTask.IsCompleted) {
    $line = $readTask.Result
    if ($null -eq $line) { break }
    if ($line.Trim() -eq "quit") { break }
    if ($line.Trim()) {
      Run-Command $line
      # Poll briskly for 1.5s so the new song + cover show up immediately
      $forceUntil = [DateTime]::UtcNow.AddMilliseconds(1500)
      $lastKey = ""
    }
    $readTask = $stdin.ReadLineAsync()
  }

  # 2) Read state and push immediately on any real change or seek jump
  $fast = [DateTime]::UtcNow -lt $forceUntil
  try {
    $st = Get-State $fast
    $key = "$($st.active)|$($st.status)|$($st.title)|$($st.artist)|$($st.artUrl.Length)"
    $pos = [double]$st.positionSec
    $sinceEmit = ([DateTime]::UtcNow - $lastEmit).TotalMilliseconds
    $expected = if ($st.status -eq "Playing" -and $lastPos -ge 0) { $lastPos + ($sinceEmit / 1000.0) } else { $lastPos }
    $jumped = ($lastPos -ge 0) -and ([Math]::Abs($pos - $expected) -gt 1.2)
    if ($key -ne $lastKey -or $jumped -or $sinceEmit -ge 3500) {
      $lastKey = $key
      $lastPos = $pos
      $lastEmit = [DateTime]::UtcNow
      Emit $st
    }
  } catch {}

  # Wait on stdin readTask so incoming commands wake up in <1ms instead of sleeping!
  $waitMs = if ($fast) { 75 } else { 220 }
  try { $readTask.Wait($waitMs) | Out-Null } catch { Start-Sleep -Milliseconds $waitMs }
}
