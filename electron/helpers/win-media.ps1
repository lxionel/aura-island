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
[Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null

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
  $session = $manager.GetCurrentSession()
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
  if ($statusMap.ContainsKey([int]$pbInfo.PlaybackStatus)) {
    $pbStatus = $statusMap[[int]$pbInfo.PlaybackStatus]
  }

  $artDataUrl = ""
  if ($mediaProps.Thumbnail) {
    try {
      $stream = Await-WinRT ($mediaProps.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
      $size = [uint32]$stream.Size
      if ($size -gt 0 -and $size -lt 2500000) {
        $reader = [Windows.Storage.Streams.DataReader]::new($stream.GetInputStreamAt(0))
        Await-WinRT ($reader.LoadAsync($size)) ([uint32]) | Out-Null
        $bytes = New-Object byte[] $size
        $reader.ReadBytes($bytes)
        $mime = if ($stream.ContentType) { $stream.ContentType } else { "image/png" }
        $artDataUrl = "data:$mime;base64," + [Convert]::ToBase64String($bytes)
      }
    } catch {}
  }

  $posSec = if ($timeline) { [Math]::Max(0, $timeline.Position.TotalSeconds) } else { 0 }
  $durSec = if ($timeline) { [Math]::Max(0, $timeline.EndTime.TotalSeconds) } else { 0 }
  $appId = ($session.SourceAppUserModelId -split '!' | Select-Object -First 1)

  @{
    active = [bool]($mediaProps.Title -or $pbStatus -ne "Stopped")
    player = $appId
    title = [string]$mediaProps.Title
    artist = [string]$mediaProps.Artist
    album = [string]$mediaProps.AlbumTitle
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
