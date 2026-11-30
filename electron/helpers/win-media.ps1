param(
  [string]$Action = "state",
  [double]$Value = 0
)

$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRT($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null

function Get-MimeFromBytes([byte[]]$b, [string]$hint) {
  if ($b -and $b.Length -ge 12) {
    if ($b[0] -eq 0xFF -and $b[1] -eq 0xD8 -and $b[2] -eq 0xFF) { return "image/jpeg" }
    if ($b[0] -eq 0x89 -and $b[1] -eq 0x50 -and $b[2] -eq 0x4E -and $b[3] -eq 0x47) { return "image/png" }
    if ($b[0] -eq 0x47 -and $b[1] -eq 0x49 -and $b[2] -eq 0x46 -and $b[3] -eq 0x38) { return "image/gif" }
    if ($b[0] -eq 0x52 -and $b[1] -eq 0x49 -and $b[2] -eq 0x46 -and $b[3] -eq 0x46 -and $b[8] -eq 0x57 -and $b[9] -eq 0x45 -and $b[10] -eq 0x42 -and $b[11] -eq 0x50) { return "image/webp" }
  }
  if ($hint -and $hint.StartsWith("image/")) { return $hint }
  return "image/jpeg"
}

function Compress-ArtBytes([byte[]]$bytes, [string]$mime) {
  if (-not $bytes -or $bytes.Length -eq 0) { return "" }
  if ($bytes.Length -le 120000) {
    return "data:$mime;base64," + [Convert]::ToBase64String($bytes)
  }
  try {
    Add-Type -AssemblyName System.Drawing
    $inMs = New-Object System.IO.MemoryStream(,$bytes)
    $img = [System.Drawing.Image]::FromStream($inMs)
    $maxSide = 256
    $ratio = [Math]::Min($maxSide / [double]$img.Width, $maxSide / [double]$img.Height)
    if ($ratio -gt 1.0) { $ratio = 1.0 }
    $w = [Math]::Max(1, [int][Math]::Round($img.Width * $ratio))
    $h = [Math]::Max(1, [int][Math]::Round($img.Height * $ratio))
    $bmp = New-Object System.Drawing.Bitmap($w, $h)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($img, 0, 0, $w, $h)
    $outMs = New-Object System.IO.MemoryStream
    $bmp.Save($outMs, [System.Drawing.Imaging.ImageFormat]::Jpeg)
    $small = $outMs.ToArray()
    $g.Dispose(); $bmp.Dispose(); $img.Dispose(); $inMs.Dispose(); $outMs.Dispose()
    if ($small -and $small.Length -gt 0) {
      return "data:image/jpeg;base64," + [Convert]::ToBase64String($small)
    }
  } catch {}
  return "data:$mime;base64," + [Convert]::ToBase64String($bytes)
}

function Read-ThumbnailDataUrl($thumbRef) {
  if (-not $thumbRef) { return "" }
  try {
    $stream = Await-WinRT ($thumbRef.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    if (-not $stream) { return "" }
    $hint = ""
    try { $hint = [string]$stream.ContentType } catch {}
    $bytes = $null
    try {
      $netStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
      $ms = New-Object System.IO.MemoryStream
      $netStream.CopyTo($ms)
      $bytes = $ms.ToArray()
      $ms.Dispose()
      $netStream.Dispose()
    } catch {
      try {
        $size = [uint32]$stream.Size
        if ($size -gt 0 -and $size -lt 5000000) {
          $reader = [Windows.Storage.Streams.DataReader]::new($stream.GetInputStreamAt(0))
          Await-WinRT ($reader.LoadAsync($size)) ([uint32]) | Out-Null
          $bytes = New-Object byte[] $size
          $reader.ReadBytes($bytes)
          $reader.Dispose()
        }
      } catch {}
    }
    try { $stream.Dispose() } catch {}
    if (-not $bytes -or $bytes.Length -eq 0 -or $bytes.Length -gt 5000000) { return "" }
    $mime = Get-MimeFromBytes $bytes $hint
    return Compress-ArtBytes $bytes $mime
  } catch {
    return ""
  }
}

$empty = @{
  active = $false
  player = ""
  title = ""
  artist = ""
  album = ""
  artUrl = ""
  status = "Stopped"
  positionSec = 0
  durationSec = 0
  canGoNext = $false
  canGoPrevious = $false
  updatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
}

try {
  $manager = Await-WinRT ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
  $session = $null
  try {
    $allSessions = $manager.GetSessions()
    if ($allSessions) {
      foreach ($s in $allSessions) {
        $pi = $s.GetPlaybackInfo()
        if ($pi -and [int]$pi.PlaybackStatus -eq 4) {
          $session = $s
          break
        }
      }
    }
  } catch {}
  if (-not $session) { $session = $manager.GetCurrentSession() }
  if (-not $session) {
    if ($Action -eq "state") { $empty | ConvertTo-Json -Compress }
    exit 0
  }

  switch ($Action) {
    "play-pause" { Await-WinRT ($session.TryTogglePlayPauseAsync()) ([bool]) | Out-Null; exit 0 }
    "next" { Await-WinRT ($session.TrySkipNextAsync()) ([bool]) | Out-Null; exit 0 }
    "previous" { Await-WinRT ($session.TrySkipPreviousAsync()) ([bool]) | Out-Null; exit 0 }
    "seek" {
      $ticks = [long]([Math]::Max(0, $Value) * 10000000)
      Await-WinRT ($session.TryChangePlaybackPositionAsync($ticks)) ([bool]) | Out-Null
      exit 0
    }
  }

  $mediaProps = Await-WinRT ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  $pbInfo = $session.GetPlaybackInfo()
  $timeline = $session.GetTimelineProperties()

  $statusMap = @{
    4 = "Playing"
    5 = "Paused"
  }
  $pbStatus = "Stopped"
  if ($pbInfo -and $statusMap.ContainsKey([int]$pbInfo.PlaybackStatus)) {
    $pbStatus = $statusMap[[int]$pbInfo.PlaybackStatus]
  }

  $titleStr = [string]$mediaProps.Title
  $artistStr = [string]$mediaProps.Artist
  $albumStr = [string]$mediaProps.AlbumTitle
  $trackKey = "$titleStr|$artistStr|$albumStr"
  $cachePath = Join-Path $env:TEMP "aura-win-art-cache.json"

  $artDataUrl = ""
  if ($titleStr) {
    try {
      if (Test-Path $cachePath) {
        $cached = Get-Content -Path $cachePath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($cached -and $cached.key -eq $trackKey -and $cached.art) {
          $artDataUrl = [string]$cached.art
        }
      }
    } catch {}
    if (-not $artDataUrl -and $mediaProps.Thumbnail) {
      $artDataUrl = Read-ThumbnailDataUrl $mediaProps.Thumbnail
      if ($artDataUrl) {
        try {
          @{ key = $trackKey; art = $artDataUrl } | ConvertTo-Json -Compress | Set-Content -Path $cachePath -Encoding UTF8
        } catch {}
      }
    }
  }

  $posSec = if ($timeline) { [Math]::Max(0, $timeline.Position.TotalSeconds) } else { 0 }
  $durSec = if ($timeline) { [Math]::Max(0, $timeline.EndTime.TotalSeconds) } else { 0 }
  $appId = ($session.SourceAppUserModelId -split '!' | Select-Object -First 1)

  @{
    active = [bool]($titleStr -or $pbStatus -ne "Stopped")
    player = $appId
    title = $titleStr
    artist = $artistStr
    album = $albumStr
    artUrl = $artDataUrl
    status = $pbStatus
    positionSec = [Math]::Round($posSec, 2)
    durationSec = [Math]::Round($durSec, 2)
    canGoNext = [bool]$pbInfo.Controls.IsNextEnabled
    canGoPrevious = [bool]$pbInfo.Controls.IsPreviousEnabled
    updatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  } | ConvertTo-Json -Compress
} catch {
  if ($Action -eq "state") { $empty | ConvertTo-Json -Compress }
}
