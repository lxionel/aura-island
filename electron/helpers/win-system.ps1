param(
  [string]$Action = "get-volume",
  [int]$Value = 50
)

$ErrorActionPreference = "SilentlyContinue"

$audioCode = @"
using System;
using System.Runtime.InteropServices;

public class AuraAudio {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumerator {}

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator {
        int NotImpl1();
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice {
        [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    }

    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioEndpointVolume {
        int f(); int g(); int h(); int i();
        [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
        int j();
        [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
        int k(); int l(); int m(); int n();
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
        [PreserveSig] int GetMute(out bool pbMute);
    }

    private static IAudioEndpointVolume GetEndpoint(int dataFlow) {
        var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
        IMMDevice device;
        enumerator.GetDefaultAudioEndpoint(dataFlow, 1, out device);
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        object obj;
        device.Activate(ref iid, 23, IntPtr.Zero, out obj);
        return (IAudioEndpointVolume)obj;
    }

    public static float GetVolume() {
        float level = 0f;
        GetEndpoint(0).GetMasterVolumeLevelScalar(out level);
        return level;
    }

    public static bool GetMute() {
        bool muted = false;
        GetEndpoint(0).GetMute(out muted);
        return muted;
    }

    public static void SetVolume(float level) {
        GetEndpoint(0).SetMasterVolumeLevelScalar(Math.Max(0f, Math.Min(1f, level)), Guid.Empty);
    }

    public static void SetMute(bool muted) {
        GetEndpoint(0).SetMute(muted, Guid.Empty);
    }

    public static bool GetMicMute() {
        bool muted = false;
        GetEndpoint(1).GetMute(out muted);
        return muted;
    }

    public static void SetMicMute(bool muted) {
        GetEndpoint(1).SetMute(muted, Guid.Empty);
    }
}
"@

function Ensure-AudioType {
  if (-not ("AuraAudio" -as [type])) {
    Add-Type -TypeDefinition $audioCode
  }
}

switch ($Action) {
  "get-volume" {
    try {
      Ensure-AudioType
      $lvl = [Math]::Round([AuraAudio]::GetVolume() * 100)
      $muted = [AuraAudio]::GetMute()
      @{ level = $lvl; muted = $muted; available = $true } | ConvertTo-Json -Compress
    } catch {
      @{ level = 50; muted = $false; available = $false } | ConvertTo-Json -Compress
    }
  }
  "set-volume" {
    try {
      Ensure-AudioType
      $clamped = [Math]::Max(0, [Math]::Min(100, $Value))
      [AuraAudio]::SetVolume($clamped / 100.0)
      if ($clamped -gt 0) { [AuraAudio]::SetMute($false) }
      @{ level = $clamped; muted = [AuraAudio]::GetMute(); available = $true } | ConvertTo-Json -Compress
    } catch {
      @{ level = $Value; muted = $false; available = $false } | ConvertTo-Json -Compress
    }
  }
  "toggle-mute" {
    try {
      Ensure-AudioType
      $next = -not [AuraAudio]::GetMute()
      [AuraAudio]::SetMute($next)
      $lvl = [Math]::Round([AuraAudio]::GetVolume() * 100)
      @{ level = $lvl; muted = $next; available = $true } | ConvertTo-Json -Compress
    } catch {
      @{ level = 50; muted = $false; available = $false } | ConvertTo-Json -Compress
    }
  }
  "get-brightness" {
    try {
      $b = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness | Select-Object -First 1
      if ($b) {
        @{ level = [int]$b.CurrentBrightness; available = $true } | ConvertTo-Json -Compress
      } else {
        @{ level = 75; available = $false } | ConvertTo-Json -Compress
      }
    } catch {
      @{ level = 75; available = $false } | ConvertTo-Json -Compress
    }
  }
  "set-brightness" {
    try {
      $clamped = [Math]::Max(5, [Math]::Min(100, $Value))
      $m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods | Select-Object -First 1
      if ($m) {
        Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{ Brightness = [byte]$clamped; Timeout = 1 } | Out-Null
        @{ level = $clamped; available = $true } | ConvertTo-Json -Compress
      } else {
        @{ level = $clamped; available = $false } | ConvertTo-Json -Compress
      }
    } catch {
      @{ level = $Value; available = $false } | ConvertTo-Json -Compress
    }
  }
  "get-mic" {
    try {
      Ensure-AudioType
      @{ muted = [AuraAudio]::GetMicMute(); available = $true } | ConvertTo-Json -Compress
    } catch {
      @{ muted = $false; available = $false } | ConvertTo-Json -Compress
    }
  }
  "toggle-mic" {
    try {
      Ensure-AudioType
      $next = -not [AuraAudio]::GetMicMute()
      [AuraAudio]::SetMicMute($next)
      @{ muted = $next; available = $true } | ConvertTo-Json -Compress
    } catch {
      @{ muted = $false; available = $false } | ConvertTo-Json -Compress
    }
  }
  "get-battery" {
    try {
      $bat = Get-CimInstance -ClassName Win32_Battery | Select-Object -First 1
      if ($bat) {
        $charging = ($bat.BatteryStatus -eq 2 -or $bat.BatteryStatus -eq 6 -or $bat.BatteryStatus -eq 7 -or $bat.BatteryStatus -eq 8 -or $bat.BatteryStatus -eq 9)
        @{ pct = [int]$bat.EstimatedChargeRemaining; charging = $charging } | ConvertTo-Json -Compress
      } else {
        @{ pct = $null; charging = $false } | ConvertTo-Json -Compress
      }
    } catch {
      @{ pct = $null; charging = $false } | ConvertTo-Json -Compress
    }
  }
  "get-control" {
    try {
      Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
      $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
      function Await-Op($op, $resType) {
        $task = $asTaskGeneric.MakeGenericMethod($resType).Invoke($null, @($op))
        $task.Wait() | Out-Null
        return $task.Result
      }
      [Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime] | Out-Null
      $radios = Await-Op ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
      $wifi = $radios | Where-Object { $_.Kind -eq 'WiFi' } | Select-Object -First 1
      $bt = $radios | Where-Object { $_.Kind -eq 'Bluetooth' } | Select-Object -First 1
      $ssid = ""
      try {
        $netsh = (netsh wlan show interfaces) -join "`n"
        if ($netsh -match "SSID\s*:\s*([^\r\n]+)") { $ssid = $matches[1].Trim() }
      } catch {}
      @{
        wifiEnabled = [bool]($wifi -and $wifi.State -eq 'On')
        wifiAvailable = [bool]($null -ne $wifi)
        wifiSsid = $ssid
        bluetoothEnabled = [bool]($bt -and $bt.State -eq 'On')
        bluetoothAvailable = [bool]($null -ne $bt)
        bluetoothDevice = ""
      } | ConvertTo-Json -Compress
    } catch {
      @{ wifiEnabled = $false; wifiAvailable = $false; wifiSsid = ""; bluetoothEnabled = $false; bluetoothAvailable = $false; bluetoothDevice = "" } | ConvertTo-Json -Compress
    }
  }
  "toggle-wifi" {
    try {
      Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
      $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
      function Await-Op($op, $resType) {
        $task = $asTaskGeneric.MakeGenericMethod($resType).Invoke($null, @($op))
        $task.Wait() | Out-Null
        return $task.Result
      }
      [Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime] | Out-Null
      $radios = Await-Op ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
      $wifi = $radios | Where-Object { $_.Kind -eq 'WiFi' } | Select-Object -First 1
      if ($wifi) {
        $next = if ($wifi.State -eq 'On') { [Windows.Devices.Radios.RadioState]::Off } else { [Windows.Devices.Radios.RadioState]::On }
        Await-Op ($wifi.SetStateAsync($next)) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null
      }
    } catch {}
    "ok"
  }
  "toggle-bt" {
    try {
      Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null
      $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
      function Await-Op($op, $resType) {
        $task = $asTaskGeneric.MakeGenericMethod($resType).Invoke($null, @($op))
        $task.Wait() | Out-Null
        return $task.Result
      }
      [Windows.Devices.Radios.Radio, Windows.System.Devices, ContentType = WindowsRuntime] | Out-Null
      $radios = Await-Op ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
      $bt = $radios | Where-Object { $_.Kind -eq 'Bluetooth' } | Select-Object -First 1
      if ($bt) {
        $next = if ($bt.State -eq 'On') { [Windows.Devices.Radios.RadioState]::Off } else { [Windows.Devices.Radios.RadioState]::On }
        Await-Op ($bt.SetStateAsync($next)) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null
      }
    } catch {}
    "ok"
  }
}
