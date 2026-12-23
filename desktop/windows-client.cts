export type ElevationComparison =
  'levelSame' | 'clientHigher' | 'appHigher' | 'levelUnknown'

export function compareElevation(
  output: string,
): ElevationComparison | undefined {
  const markers = new Set(output.trim().split(/\r?\n/))
  if (
    !markers.has('#uxOne') ||
    markers.has('#uxNone') ||
    markers.has('#uxMany')
  )
    return undefined
  const allowed = [
    'levelSame',
    'clientHigher',
    'appHigher',
    'levelUnknown',
  ] as const
  const found = allowed.filter((state) => markers.has('#' + state))
  return found.length === 1 ? found[0] : 'levelUnknown'
}

// Fixed script only. Return local executable paths and status markers, never
// command lines, process IDs, or a user-supplied PowerShell expression.
export const clientPathScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$currentSession = (Get-Process -Id $PID).SessionId
$clients = @(Get-Process -Name 'LeagueClient*' | Where-Object {
  $_.SessionId -eq $currentSession -and $_.ProcessName -in 'LeagueClient','LeagueClientUx'
})
$ux = @($clients | Where-Object { $_.ProcessName -eq 'LeagueClientUx' })
$uxCount = $ux.Count
if ($uxCount -eq 0) { '#uxNone' }
elseif ($uxCount -eq 1) { '#uxOne' }
else { '#uxMany' }

function Initialize-RiftLensImage {
  if ('RiftLensImage' -as [type]) { return }
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class RiftLensImage {
  const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern IntPtr OpenProcess(uint access, bool inherit, int processId);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder path, ref int length);
  [DllImport("kernel32.dll")]
  static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")]
  static extern IntPtr GetCurrentProcess();
  [DllImport("advapi32.dll", SetLastError=true)]
  static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr handle);
  [DllImport("advapi32.dll", SetLastError=true)]
  static extern bool GetTokenInformation(IntPtr handle, int infoClass, out uint elevated, uint size, out uint length);

  // Read only the same yes/no elevation property shown by Task Manager.
  private static bool? IsElevated(IntPtr process) {
    const uint TOKEN_QUERY = 0x0008;
    const int TokenElevation = 20;
    IntPtr handle;
    if (!OpenProcessToken(process, TOKEN_QUERY, out handle)) return null;
    try {
      uint elevated, length;
      if (!GetTokenInformation(handle, TokenElevation, out elevated, sizeof(uint), out length)
          || length != sizeof(uint)) return null;
      return elevated != 0;
    } finally {
      CloseHandle(handle);
    }
  }

  public static string CompareElevation(int processId) {
    IntPtr process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, processId);
    if (process == IntPtr.Zero) return "#levelUnknown";
    try {
      bool? client = IsElevated(process);
      bool? app = IsElevated(GetCurrentProcess());
      if (!client.HasValue || !app.HasValue) return "#levelUnknown";
      if (client == app) return "#levelSame";
      return client.Value ? "#clientHigher" : "#appHigher";
    } finally {
      CloseHandle(process);
    }
  }

  public static string Read(int processId) {
    IntPtr process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, processId);
    if (process == IntPtr.Zero)
      return Marshal.GetLastWin32Error() == 5 ? "#denied" : "#hidden";
    try {
      int length = 32768;
      StringBuilder path = new StringBuilder(length);
      if (QueryFullProcessImageName(process, 0, path, ref length))
        return path.ToString();
      return Marshal.GetLastWin32Error() == 5 ? "#denied" : "#hidden";
    } finally {
      CloseHandle(process);
    }
  }
}
'@
}

# This helper is launched directly by the app with its normal inherited rights.
# An unavailable comparison must not prevent any of the path queries.
if ($uxCount -eq 1) {
  try {
    Initialize-RiftLensImage
    [RiftLensImage]::CompareElevation($ux[0].Id)
  } catch {
    '#levelUnknown'
  }
}
try {
  $paths = @($clients | ForEach-Object { $_.Path } | Where-Object { $_ })
  if ($paths.Count) {
    $paths
    if ($paths.Count -eq $clients.Count) { exit 0 }
    '#modulePartial'
  }
} catch {
  '#moduleFailed'
}

# Some PowerShell hosts expose the main module path only through CIM.
$filter = "SessionId=$currentSession AND (Name='LeagueClient.exe' OR Name='LeagueClientUx.exe')"
$instances = @()
try {
  $instances = @(Get-CimInstance -ClassName Win32_Process -Filter $filter -Property ExecutablePath,ProcessId)
  $paths = @($instances | ForEach-Object { $_.ExecutablePath } | Where-Object { $_ })
  if ($paths.Count) {
    '#cim'
    $paths
    if ($paths.Count -ge $clients.Count -and $paths.Count -eq $instances.Count) { exit 0 }
    '#cimPartial'
  }
} catch {
  '#cimFailed'
}
if (!$clients.Count) {
  if ($instances.Count) { '#hidden' } else { '#noClient' }
  exit 0
}

# Query the image name without needing to read process modules.
try {
  Initialize-RiftLensImage
  $images = @($clients | ForEach-Object { [RiftLensImage]::Read($_.Id) })
  if (@($images | Where-Object { $_ -notlike '#*' }).Count) { '#image' }
  $images
} catch {
  '#imageFailed'
}
`
