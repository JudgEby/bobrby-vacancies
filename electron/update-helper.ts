import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * The PowerShell helper that finishes an update after the program has closed.
 *
 * The running app cannot overwrite itself (Windows locks the exe and the
 * loaded DLLs), so it downloads, verifies and — for the portable build —
 * unpacks the update, starts this helper in its own process from the temp
 * folder, asks Electron to quit, and the helper does the swap once the old
 * process is gone. `startUpdateHelper` launches it through `launch.ps1` and
 * resolves only after the helper's first log line confirms it started.
 *
 * - installed: runs the NSIS installer with `/S` (per-user, no elevation),
 *   then starts the exe again. The data folder in `%APPDATA%` is untouched.
 * - portable: renames the app folder to a sibling backup, moves the staged
 *   folder into its place, moves `data` from the backup into the new folder,
 *   and starts the new exe. If the new exe exits during the watch window the
 *   backup is restored and the old exe is started again. When the new copy
 *   already migrated the database (a pre-migration copy sits in
 *   `data\backups`), the old exe gets that copy as its database and the new
 *   folder with its migrated data is kept as `<app folder>.failed-*` instead
 *   of being deleted, so the newer exe stays available.
 *
 * Every wait is bounded; each step writes to `apply.log` in the attempt's
 * temp folder.
 *
 * Working directory matters on Windows: a folder cannot be renamed while any
 * process uses it as its working directory, and Explorer starts the app with
 * its own folder as the working directory. So the launcher runs in the
 * attempt folder, starts the helper with that folder explicitly, and the
 * helper starts the relaunched app with its app folder back.
 */
export type HelperSpec =
  | {
      mode: "installed";
      oldPid: number;
      exePath: string;
      installerPath: string;
      logPath: string;
      watchSeconds?: number;
    }
  | {
      mode: "portable";
      oldPid: number;
      exePath: string;
      appDir: string;
      stagingDir: string;
      logPath: string;
      watchSeconds?: number;
    };

export function helperArguments(scriptPath: string, spec: HelperSpec): string[] {
  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-WindowStyle",
    "Hidden",
    "-File",
    scriptPath,
    "-Mode",
    spec.mode,
    "-OldPid",
    String(spec.oldPid),
    "-ExePath",
    spec.exePath,
  ];
  if (spec.mode === "installed") {
    args.push("-Installer", spec.installerPath);
  } else {
    args.push("-AppDir", spec.appDir, "-StagingDir", spec.stagingDir);
  }
  args.push(
    "-LogPath",
    spec.logPath,
    "-WatchSeconds",
    String(spec.watchSeconds ?? 10),
  );
  return args;
}

export function helperScript(): string {
  return `param(
  [Parameter(Mandatory=$true)][ValidateSet('installed','portable')][string]$Mode,
  [Parameter(Mandatory=$true)][int]$OldPid,
  [Parameter(Mandatory=$true)][string]$ExePath,
  [string]$Installer = '',
  [string]$AppDir = '',
  [string]$StagingDir = '',
  [string]$LogPath = '',
  [int]$WatchSeconds = 10
)
$ErrorActionPreference = 'Stop'

function Log([string]$text) {
  if ($LogPath -ne '') {
    try {
      Add-Content -LiteralPath $LogPath -Value ((Get-Date -Format o) + ' ' + $text) -Encoding UTF8
    } catch {
    }
  }
}

function Wait-OldExit([int]$ProcessId, [int]$Seconds) {
  $attempts = [Math]::Max(1, $Seconds * 5)
  for ($i = 0; $i -lt $attempts; $i++) {
    $running = $null
    try {
      $running = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    } catch {
      $running = $null
    }
    if ($null -eq $running) { return $true }
    Start-Sleep -Milliseconds 200
  }
  return $false
}

function Start-App([string]$path) {
  try {
    $folder = Split-Path -Parent $path
    if ([string]::IsNullOrEmpty($folder)) {
      Start-Process -FilePath $path | Out-Null
    } else {
      # Give the app its own folder as the working directory, as a
      # double-click does; it must not inherit the helper's temp folder.
      Start-Process -FilePath $path -WorkingDirectory $folder | Out-Null
    }
    return $true
  } catch {
    Log ('could not start ' + $path + ': ' + $_.Exception.Message)
    return $false
  }
}

function Apply-Installed {
  Log ('mode installed; waiting for process ' + $OldPid)
  if (-not (Wait-OldExit $OldPid 60)) {
    Log 'old process did not exit; giving up'
    Start-App $ExePath | Out-Null
    return 1
  }
  if (-not (Test-Path -LiteralPath $Installer)) {
    Log 'installer file is missing'
    Start-App $ExePath | Out-Null
    return 1
  }
  Log 'running the installer silently'
  $installerProcess = $null
  try {
    $installerProcess = Start-Process -FilePath $Installer -ArgumentList '/S' -PassThru -Wait
  } catch {
    Log ('installer could not start: ' + $_.Exception.Message)
    Start-App $ExePath | Out-Null
    return 1
  }
  $exitCode = $installerProcess.ExitCode
  Log ('installer exit code ' + $exitCode)
  if ($exitCode -ne 0) {
    Log 'installer failed; relaunching the old copy'
    Start-App $ExePath | Out-Null
    return 1
  }
  Start-Sleep -Milliseconds 500
  if (-not (Test-Path -LiteralPath $ExePath)) {
    Log 'installed exe is missing after the installer'
    return 1
  }
  Remove-Item -LiteralPath $Installer -Force -ErrorAction SilentlyContinue
  Log 'starting the updated app'
  Start-App $ExePath | Out-Null
  return 0
}

function Undo-Portable([string]$Folder, [string]$Backup, [string]$OldExe, [bool]$DataMoved) {
  Log 'rolling back'
  $newData = Join-Path $Folder 'data'
  $backupData = Join-Path $Backup 'data'
  $keepNewFolder = $false
  if ($DataMoved -and (Test-Path -LiteralPath $newData) -and (-not (Test-Path -LiteralPath $backupData))) {
    # If the new copy migrated the database, its backups folder holds a copy
    # in the old schema. The old exe cannot open the newer schema, so keep the
    # new folder (with its data) as *.failed-* for the user and give the old
    # copy its pre-migration database from that backup.
    $migrationBackups = @()
    $backupDir = Join-Path $newData 'backups'
    try {
      if (Test-Path -LiteralPath $backupDir) {
        $migrationBackups = @(Get-ChildItem -LiteralPath $backupDir -Filter '*.db' -File | Sort-Object LastWriteTimeUtc -Descending)
      }
    } catch {
      $migrationBackups = @()
    }
    if ($migrationBackups.Count -gt 0) {
      try {
        if (-not (Test-Path -LiteralPath $backupData)) {
          New-Item -ItemType Directory -Path $backupData -Force | Out-Null
        }
        Copy-Item -LiteralPath $migrationBackups[0].FullName -Destination (Join-Path $backupData 'app.db') -Force
        $keepNewFolder = $true
        Log ('the new copy migrated the database; keeping it and restoring the old database from ' + $migrationBackups[0].FullName)
      } catch {
        Log ('could not restore the old database from backups (' + $_.Exception.Message + '); leaving the new folder in place')
        return
      }
    } else {
      try {
        Move-Item -LiteralPath $newData -Destination $backupData -ErrorAction Stop
        Log 'moved data back into the backup'
      } catch {
        Log ('could not move data back: ' + $_.Exception.Message)
      }
    }
  }
  if ($keepNewFolder) {
    $failed = $Folder + '.failed-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
    try {
      Move-Item -LiteralPath $Folder -Destination $failed -ErrorAction Stop
      Log ('kept the new folder at ' + $failed)
    } catch {
      Log ('could not move the new folder aside: ' + $_.Exception.Message)
    }
  } elseif (Test-Path -LiteralPath $Folder) {
    $removed = $false
    for ($i = 0; $i -lt 10; $i++) {
      try {
        Remove-Item -LiteralPath $Folder -Recurse -Force -ErrorAction Stop
        $removed = $true
        break
      } catch {
        Start-Sleep -Milliseconds 300
      }
    }
    if (-not $removed) {
      $failed = $Folder + '.failed-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
      try {
        Move-Item -LiteralPath $Folder -Destination $failed -ErrorAction SilentlyContinue
        Log ('failed folder kept at ' + $failed)
      } catch {
        Log ('could not move the failed folder: ' + $_.Exception.Message)
      }
    }
  }
  if (Test-Path -LiteralPath $Backup) {
    try {
      Move-Item -LiteralPath $Backup -Destination $Folder -ErrorAction Stop
      Log 'restored the old folder'
    } catch {
      Log ('could not restore the old folder: ' + $_.Exception.Message)
    }
  }
  Start-App $OldExe | Out-Null
}

function Apply-Portable {
  Log ('mode portable; waiting for process ' + $OldPid)
  if (-not (Wait-OldExit $OldPid 60)) {
    Log 'old process did not exit; giving up'
    Start-App $ExePath | Out-Null
    return 1
  }
  $parent = Split-Path -Parent $AppDir
  $leaf = Split-Path -Leaf $AppDir
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $backup = Join-Path $parent ($leaf + '.old-' + $stamp)
  $n = 2
  while (Test-Path -LiteralPath $backup) {
    $backup = Join-Path $parent ($leaf + '.old-' + $stamp + '-' + $n)
    $n += 1
  }
  $moved = $false
  for ($i = 0; $i -lt 20; $i++) {
    try {
      Move-Item -LiteralPath $AppDir -Destination $backup -ErrorAction Stop
      $moved = $true
      break
    } catch {
      Log ('rename app folder attempt ' + $i + ' failed: ' + $_.Exception.Message)
      Start-Sleep -Milliseconds 500
    }
  }
  if (-not $moved) {
    Log 'could not rename the app folder; relaunching the old copy'
    Start-App $ExePath | Out-Null
    return 1
  }
  $placed = $false
  for ($i = 0; $i -lt 20; $i++) {
    try {
      Move-Item -LiteralPath $StagingDir -Destination $AppDir -ErrorAction Stop
      $placed = $true
      break
    } catch {
      Log ('place new folder attempt ' + $i + ' failed: ' + $_.Exception.Message)
      Start-Sleep -Milliseconds 500
    }
  }
  if (-not $placed) {
    Log 'could not place the new folder; restoring the old one'
    try {
      Move-Item -LiteralPath $backup -Destination $AppDir -ErrorAction Stop
    } catch {
      Log ('restore failed: ' + $_.Exception.Message)
    }
    Start-App $ExePath | Out-Null
    return 1
  }
  $dataMoved = $false
  $oldData = Join-Path $backup 'data'
  $newData = Join-Path $AppDir 'data'
  if (Test-Path -LiteralPath $oldData) {
    try {
      if (Test-Path -LiteralPath $newData) {
        Remove-Item -LiteralPath $newData -Recurse -Force -ErrorAction Stop
      }
      Move-Item -LiteralPath $oldData -Destination $newData -ErrorAction Stop
      $dataMoved = $true
    } catch {
      Log ('could not move the data folder: ' + $_.Exception.Message)
      Undo-Portable $AppDir $backup $ExePath $false
      return 1
    }
  }
  $newExe = Join-Path $AppDir (Split-Path -Leaf $ExePath)
  Log ('starting ' + $newExe)
  $child = $null
  try {
    # The new app gets its own folder as the working directory; it must not
    # inherit the helper's temp folder.
    $child = Start-Process -FilePath $newExe -WorkingDirectory $AppDir -PassThru
  } catch {
    Log ('could not start the updated app: ' + $_.Exception.Message)
    Undo-Portable $AppDir $backup $ExePath $dataMoved
    return 1
  }
  $ticks = [Math]::Max(1, $WatchSeconds * 4)
  $exitedEarly = $false
  for ($i = 0; $i -lt $ticks; $i++) {
    Start-Sleep -Milliseconds 250
    if ($null -ne $child) {
      try {
        $child.Refresh()
        if ($child.HasExited) {
          $exitedEarly = $true
          break
        }
      } catch {
      }
    }
  }
  if ($exitedEarly) {
    Log 'the updated app exited during the watch window'
    Undo-Portable $AppDir $backup $ExePath $dataMoved
    return 1
  }
  Log 'the updated app is running'
  $removed = $false
  for ($i = 0; $i -lt 12; $i++) {
    try {
      Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction Stop
      $removed = $true
      break
    } catch {
      Start-Sleep -Milliseconds 500
    }
  }
  if ($removed) {
    Log 'backup folder removed'
  } else {
    Log ('backup folder stayed at ' + $backup)
  }
  return 0
}

$result = 1
try {
  if ($Mode -eq 'installed') {
    $result = Apply-Installed
  } else {
    $result = Apply-Portable
  }
} catch {
  Log ('unexpected failure: ' + $_.Exception.Message)
  $result = 1
}
Log ('finished with ' + $result)
exit $result
`;
}

/** Writes `apply.ps1` into the attempt's temp folder and returns its path. */
export function writeHelperScript(folder: string): string {
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "apply.ps1");
  // Keep the script ASCII: Windows PowerShell 5.1 reads BOM-less files as ANSI.
  writeFileSync(path, helperScript(), "utf8");
  return path;
}

/** The launcher script that puts the real helper into its own process. */
export const LAUNCHER_SCRIPT = "launch.ps1";

/**
 * The launcher cannot use `detached: true`: on Windows Node then creates the
 * child with DETACHED_PROCESS, and Windows PowerShell 5.1 exits with code 0
 * without running a script started that way. So the launcher runs
 * non-detached, starts `apply.ps1` via `Start-Process -WindowStyle Hidden`
 * (which survives the app's quit) and proves the start by waiting for the
 * first line in `apply.log`.
 */
export function launcherScript(): string {
  return `param(
  [int]$StartTimeoutSeconds = 10
)
$ErrorActionPreference = 'Stop'

function Log-Launch([string]$text) {
  [Console]::Error.WriteLine((Get-Date -Format o) + ' ' + $text)
}

function Quote-Arg([string]$value) {
  if ($value -eq '') { return '""' }
  if ($value -notmatch '[\\s"]') { return $value }
  $escaped = $value.Replace('"', '\\"')
  if ($escaped.EndsWith('\\')) { $escaped = $escaped + '\\' }
  return '"' + $escaped + '"'
}

try {
  $raw = $env:BOBRBY_HELPER_ARGS
  $logPath = $env:BOBRBY_HELPER_LOG
  if ([string]::IsNullOrWhiteSpace($raw)) { throw 'BOBRBY_HELPER_ARGS is missing' }
  if ([string]::IsNullOrWhiteSpace($logPath)) { throw 'BOBRBY_HELPER_LOG is missing' }
  $parsed = $raw | ConvertFrom-Json
  $helperArgs = @()
  foreach ($item in $parsed) { $helperArgs += [string]$item }
  if ($helperArgs.Count -eq 0) { throw 'the helper argument list is empty' }
  $argLine = ($helperArgs | ForEach-Object { Quote-Arg ([string]$_) }) -join ' '
  $launcher = Start-Process -FilePath 'powershell.exe' -ArgumentList $argLine -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
  $deadline = (Get-Date).AddSeconds([Math]::Max(1, $StartTimeoutSeconds))
  $started = $false
  while ((Get-Date) -lt $deadline) {
    try {
      if (Test-Path -LiteralPath $logPath) {
        $item = Get-Item -LiteralPath $logPath -ErrorAction Stop
        if ($item.Length -gt 0) { $started = $true; break }
      }
    } catch {
    }
    if ($null -ne $launcher) {
      try {
        $launcher.Refresh()
        if ($launcher.HasExited) {
          Start-Sleep -Milliseconds 100
          if (Test-Path -LiteralPath $logPath) {
            $item = Get-Item -LiteralPath $logPath -ErrorAction SilentlyContinue
            if ($null -ne $item -and $item.Length -gt 0) { $started = $true }
          }
          break
        }
      } catch {
      }
    }
    Start-Sleep -Milliseconds 100
  }
  if ($started) {
    Log-Launch 'helper started'
    exit 0
  }
  $exitInfo = ''
  if ($null -ne $launcher) {
    try {
      $launcher.Refresh()
      if ($launcher.HasExited) { $exitInfo = ' (helper exited with code ' + $launcher.ExitCode + ')' }
    } catch {
    }
  }
  Log-Launch ('helper did not start within ' + $StartTimeoutSeconds + ' s' + $exitInfo)
  exit 1
} catch {
  Log-Launch ('unexpected failure: ' + $_.Exception.Message)
  exit 1
}
`;
}

export function launcherArguments(scriptPath: string, startTimeoutSeconds?: number): string[] {
  const args = [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-WindowStyle",
    "Hidden",
    "-File",
    scriptPath,
  ];
  if (startTimeoutSeconds !== undefined) {
    args.push("-StartTimeoutSeconds", String(startTimeoutSeconds));
  }
  return args;
}

/** Writes `launch.ps1` into the attempt folder and returns its path. */
export function writeLauncherScript(folder: string): string {
  mkdirSync(folder, { recursive: true });
  const path = join(folder, LAUNCHER_SCRIPT);
  // Keep the script ASCII: Windows PowerShell 5.1 reads BOM-less files as ANSI.
  writeFileSync(path, launcherScript(), "utf8");
  return path;
}

export interface StartUpdateHelperOptions {
  startTimeoutSeconds?: number;
  /** Hard deadline for the launcher process itself; defaults to the helper timeout plus 20 s. */
  launcherTimeoutMs?: number;
  /** Test seam for the launcher process. */
  spawnProcess?: typeof spawn;
}

/**
 * Starts the update helper and resolves only after the helper wrote its first
 * line to `apply.log` (proof that the helper actually started). Rejects when
 * it never starts, so the updater keeps the program open instead of closing
 * it for nothing.
 */
export function startUpdateHelper(
  args: string[],
  logPath: string,
  options: StartUpdateHelperOptions = {},
): Promise<void> {
  const fileIndex = args.indexOf("-File");
  const helperScriptPath = fileIndex >= 0 ? args[fileIndex + 1] : undefined;
  if (helperScriptPath === undefined) {
    return Promise.reject(new Error("the update helper arguments have no script path"));
  }
  const launcherPath = writeLauncherScript(dirname(helperScriptPath));
  const spawnProcess = options.spawnProcess ?? spawn;
  const child = spawnProcess(
    "powershell.exe",
    launcherArguments(launcherPath, options.startTimeoutSeconds),
    {
      env: {
        ...process.env,
        BOBRBY_HELPER_ARGS: JSON.stringify(args),
        BOBRBY_HELPER_LOG: logPath,
      },
      cwd: dirname(helperScriptPath),
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    },
  );
  const launcherTimeoutMs =
    options.launcherTimeoutMs ?? ((options.startTimeoutSeconds ?? 10) + 20) * 1000;
  return new Promise((resolve, reject) => {
    let settled = false;
    let stderr = "";
    let timer: NodeJS.Timeout | null = null;
    const finish = (error: unknown | null): void => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      if (error === null) resolve();
      else reject(error);
    };
    timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // The launcher may already be gone.
      }
      finish(new Error(`the update helper launcher did not finish within ${launcherTimeoutMs} ms`));
    }, launcherTimeoutMs);
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2_000);
    });
    child.once("error", (error) => {
      finish(new Error(`could not start PowerShell: ${error.message}`));
    });
    child.once("close", (code) => {
      if (code === 0) {
        finish(null);
        return;
      }
      const detail = stderr.trim();
      const exit = code === null ? "without an exit code" : String(code);
      finish(
        new Error(
          `the update helper did not start (launcher exited with ${exit}${detail === "" ? "" : `: ${detail}`})`,
        ),
      );
    });
  });
}
