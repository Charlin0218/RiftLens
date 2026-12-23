// Fixed script only. Return local executable paths and status markers, never
// command lines, process IDs, or a user-supplied PowerShell expression.
export const clientPathScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$currentSession = (Get-Process -Id $PID).SessionId
$clients = @(Get-Process -Name 'LeagueClient*' | Where-Object {
  $_.SessionId -eq $currentSession -and $_.ProcessName -in 'LeagueClient','LeagueClientUx'
})
$uxCount = @($clients | Where-Object { $_.ProcessName -eq 'LeagueClientUx' }).Count
if ($uxCount -eq 0) { '#uxNone' }
elseif ($uxCount -eq 1) { '#uxOne' }
else { '#uxMany' }
try {
  $paths = @($clients | ForEach-Object { $_.Path } | Where-Object { $_ })
  if ($paths.Count) {
    $paths
    exit 0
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
    exit 0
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
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class RiftLensImage {
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern IntPtr OpenProcess(uint access, bool inherit, int processId);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder path, ref int length);
  [DllImport("kernel32.dll")]
  static extern bool CloseHandle(IntPtr handle);

  public static string Read(int processId) {
    const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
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
  '#image'
  foreach ($client in $clients) {
    [RiftLensImage]::Read($client.Id)
  }
} catch {
  '#imageFailed'
}
`
