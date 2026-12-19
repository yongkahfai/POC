'use strict';

const { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, shell, Tray } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  POWER_PLAN_GUIDS,
  PROFILE_IDS,
  PROFILE_META,
  normalizeProcessName,
  isProtectedProcess,
  resolveRunCommandExecutable,
  computeSystemCpuPercent,
  computeProcessCpuPercent,
  evaluateRepairOutcome,
  evaluateDiskCleanOutcome,
  evaluateRecycleBinResult,
  buildTaskSchedulerXml,
  parseTaskSchedulerXml,
  resolveHeadlessPowerRequirement,
  shouldRunOnCurrentPower,
  buildStartupApprovedBytes,
  isStartupApprovedEnabled,
  isAllowedNavigationUrl,
  verifySafeDirectoryRoot,
  verifyRealPathInsideRoot,
  isValidProfileId,
  isValidPowerGuid,
  cloneDefaultLevers,
  sanitizeProfileLevers,
  parsePowercfgActiveScheme,
  parsePowercfgTimeoutOutput,
  parseRegDwordOutput,
  evaluateProfileApplyOutcome,
  planBaselineRestoreSteps,
  shouldHideWindowOnClose,
  buildTrayTooltip,
} = require('./coreRules.cjs');

const IS_WIN = process.platform === 'win32';
const TASK_NAME = 'CorePulseSmartPerformanceScan';
const MAX_SCAN_ENTRIES_PER_ROOT = 8000;
const POWER_GUIDS = POWER_PLAN_GUIDS;

// Runtime Windows elevation state (Administrator vs Standard User)
let isRunningAsAdmin = false;

// Main window, System Tray, and profile optimization runtime state
let mainWindow = null;
let appTray = null;
let isQuitting = false;
let profileOpBusy = false;
let busyProfileId = null;
let restoringBaseline = false;
let lastKnownPowerName = null;
let cachedProfileTrayState = null;

// Operation lock, monotonic scan IDs, cancellation set, and immutable per-scan snapshots
let activeOperation = 'idle'; // 'idle' | 'scanning' | 'repairing'
let nextScanSeq = 1;
let activeScanId = null;
const cancelledScanIds = new Set();
const scanSnapshots = new Map();
let latestScanId = null;

// Telemetry monotonic sample sequence & per-PID CPU tracking
let telemetrySampleSeq = 0;
let lastProcessCpuSample = {
  timestampMs: 0,
  byPid: new Map(),
};

// Latest Disk Analyzer enumerated paths
const diskSnapshotByTarget = {
  'f-temp-win': { files: [], roots: [], capHit: false },
  'f-temp-shader': { files: [], roots: [], capHit: false },
  'f-temp-recycle': { bytes: 0, count: 0 },
};

function runCommand(file, args, timeoutMs = 20000, extraEnv = null) {
  return new Promise((resolve) => {
    const env = extraEnv ? { ...process.env, ...extraEnv } : process.env;
    execFile(
      file,
      args,
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, env },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          stdout: (stdout || '').trim(),
          stderr: (stderr || '').trim(),
          error: error ? error.message : null,
        });
      }
    );
  });
}

function runPowerShell(script, timeoutMs = 25000, extraEnv = null) {
  if (!IS_WIN) {
    return Promise.resolve({
      ok: false,
      stdout: '',
      stderr: 'Windows PowerShell is only available on Windows.',
      error: 'Unsupported OS',
    });
  }
  return runCommand(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    timeoutMs,
    extraEnv
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Detect whether the current Windows process holds Administrator privileges.
 */
async function checkIsWindowsAdmin() {
  if (!IS_WIN) return false;
  const res = await runPowerShell(
    `([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`,
    8000
  );
  return res.ok && res.stdout.trim().toLowerCase() === 'true';
}

/**
 * Trigger a Windows UAC elevation relaunch using ShellExecute "runas".
 * Passes --elevation-attempted so a failed or denied prompt never loops.
 */
async function relaunchElevated() {
  if (!IS_WIN) {
    return { ok: false, error: 'Administrator elevation is only available on Windows.' };
  }
  const passArgs = process.argv.slice(1);

  const res = await runPowerShell(
    `
      try {
        $argList = @()
        if ($env:CP_RELAUNCH_ARGS) {
          $argList = @(ConvertFrom-Json $env:CP_RELAUNCH_ARGS)
        }
        if ($argList.Count -gt 0) {
          Start-Process -FilePath $env:CP_EXEC_PATH -ArgumentList $argList -Verb RunAs -ErrorAction Stop
        } else {
          Start-Process -FilePath $env:CP_EXEC_PATH -Verb RunAs -ErrorAction Stop
        }
        'OK'
      } catch {
        "ERR:$($_.Exception.Message)"
      }
    `,
    15000,
    {
      CP_EXEC_PATH: process.execPath,
      CP_RELAUNCH_ARGS: JSON.stringify(passArgs),
    }
  );

  if (res.ok && res.stdout.includes('OK')) {
    return { ok: true, error: null };
  }
  const errMsg = res.stdout?.startsWith('ERR:')
    ? res.stdout.slice(4)
    : res.stderr || res.error || 'Elevation was declined or cancelled.';
  return { ok: false, error: errMsg };
}

function getBrowserCacheDirs() {
  const localAppData = process.env.LOCALAPPDATA || '';
  if (!localAppData) return [];
  return [
    path.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache', 'Cache_Data'),
    path.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Code Cache'),
    path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Cache', 'Cache_Data'),
    path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Code Cache'),
    path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Cache', 'Cache_Data'),
  ].filter((p) => fs.existsSync(p));
}

function getCrashDumpDirs() {
  const dirs = [];
  if (process.env.LOCALAPPDATA) {
    const crashDir = path.join(process.env.LOCALAPPDATA, 'CrashDumps');
    if (fs.existsSync(crashDir)) dirs.push(crashDir);
  }
  const winTemp = path.join(process.env.WINDIR || 'C:\\Windows', 'Temp');
  if (fs.existsSync(winTemp)) dirs.push(winTemp);
  return dirs;
}

/**
 * Measure directory and record exact disclosed file paths (up to maxEntries).
 * Rejects symlinked/junctioned roots and ancestors BEFORE opening the directory,
 * and skips symlinks/junctions inside the tree.
 */
function measureDirectoryWithFiles(dirPath, maxEntries = MAX_SCAN_ENTRIES_PER_ROOT) {
  let bytes = 0;
  let files = 0;
  let capHit = false;
  const filePaths = [];

  if (!dirPath || !fs.existsSync(dirPath)) {
    return { bytes: 0, files: 0, capHit: false, filePaths: [], blockedRoot: false, blockedReason: null };
  }

  const rootCheck = verifySafeDirectoryRoot(dirPath);
  if (!rootCheck.ok) {
    return {
      bytes: 0,
      files: 0,
      capHit: false,
      filePaths: [],
      blockedRoot: rootCheck.reason !== 'root-unreadable',
      blockedReason: rootCheck.reason,
    };
  }

  const stack = [dirPath];
  while (stack.length > 0) {
    if (files >= maxEntries) {
      capHit = true;
      break;
    }
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (files >= maxEntries) {
        capHit = true;
        break;
      }
      const fullPath = path.join(current, entry.name);
      try {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          const checkDir = verifyRealPathInsideRoot(fullPath, dirPath, { expectDirectory: true });
          if (checkDir.ok) stack.push(fullPath);
        } else if (entry.isFile()) {
          const checkFile = verifyRealPathInsideRoot(fullPath, dirPath);
          if (!checkFile.ok) continue;
          const stat = fs.lstatSync(fullPath);
          bytes += stat.size;
          files += 1;
          filePaths.push(fullPath);
        }
      } catch {
        // Skip locked/inaccessible files
      }
    }
  }

  return { bytes, files, capHit, filePaths, blockedRoot: false, blockedReason: null };
}

function measureDirectoriesWithFiles(dirs, maxEntriesPerRoot = MAX_SCAN_ENTRIES_PER_ROOT) {
  let bytes = 0;
  let files = 0;
  let capHit = false;
  const filePaths = [];
  const blockedRoots = [];

  for (const dir of dirs) {
    const m = measureDirectoryWithFiles(dir, maxEntriesPerRoot);
    if (m.blockedRoot) {
      blockedRoots.push(dir);
      continue;
    }
    bytes += m.bytes;
    files += m.files;
    if (m.capHit) capHit = true;
    for (const fp of m.filePaths) {
      filePaths.push(fp);
    }
  }

  return { bytes, files, capHit, filePaths, blockedRoots };
}

/**
 * Delete ONLY the exact enumerated file paths from the scan snapshot, verifying full-chain
 * root + ancestor + intermediate-directory realpath safety before unlinking.
 * Distinguishes already-gone files (ENOENT inside a verified safe root) from locked/skipped files,
 * and returns remainingFiles so partial retries only re-attempt files still on disk.
 */
function deleteEnumeratedFiles(filePaths, allowedRoots) {
  let freedBytes = 0;
  let removedFiles = 0;
  let alreadyGoneFiles = 0;
  let skippedFiles = 0;
  const remainingFiles = [];
  const roots = Array.isArray(allowedRoots) ? allowedRoots.filter(Boolean) : [];
  const candidateDirs = new Set();

  for (const filePath of filePaths) {
    if (typeof filePath !== 'string' || !filePath) continue;

    let matchingRoot = null;
    let isAlreadyGone = false;
    for (const root of roots) {
      const check = verifyRealPathInsideRoot(filePath, root);
      if (check.ok) {
        matchingRoot = root;
        break;
      }
      if (check.reason === 'already-gone') {
        isAlreadyGone = true;
      }
    }

    if (!matchingRoot) {
      if (isAlreadyGone) {
        alreadyGoneFiles += 1;
      } else {
        skippedFiles += 1;
        remainingFiles.push(filePath);
      }
      continue;
    }

    try {
      const lstat = fs.lstatSync(filePath);
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        skippedFiles += 1;
        remainingFiles.push(filePath);
        continue;
      }
      const size = lstat.size;
      fs.unlinkSync(filePath);
      freedBytes += size;
      removedFiles += 1;
      candidateDirs.add(path.dirname(filePath));
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        alreadyGoneFiles += 1;
      } else {
        skippedFiles += 1;
        remainingFiles.push(filePath);
      }
    }
  }

  // Best-effort removal of now-empty subdirectories strictly verified inside safe roots
  const sortedDirs = [...candidateDirs].sort((a, b) => b.length - a.length);
  for (const dir of sortedDirs) {
    const verified = roots.some(
      (root) => verifyRealPathInsideRoot(dir, root, { expectDirectory: true }).ok
    );
    if (verified) {
      try {
        fs.rmdirSync(dir);
      } catch {
        // Ignore non-empty or locked dirs
      }
    }
  }

  return { freedBytes, removedFiles, alreadyGoneFiles, skippedFiles, remainingFiles };
}

/**
 * Re-measure the live Windows Recycle Bin right before emptying, unconditionally execute
 * Clear-RecycleBin -Force -ErrorAction Stop, verify remaining items === 0, and return
 * actual live emptied counts/bytes.
 */
async function emptyLiveRecycleBin() {
  if (!IS_WIN) {
    return { emptied: false, freedBytes: 0, removedCount: 0, error: 'Unsupported OS' };
  }
  const res = await runPowerShell(`
    try {
      $shell = New-Object -ComObject Shell.Application
      $bin = $shell.NameSpace(10)
      $beforeItems = @($bin.Items())
      $beforeCount = $beforeItems.Count
      $beforeBytes = [int64]0
      foreach ($it in $beforeItems) { $beforeBytes += [int64]$it.Size }

      $clearExecuted = $true
      $clearSucceeded = $false
      $clearErr = $null
      try {
        Clear-RecycleBin -Force -ErrorAction Stop
        $clearSucceeded = $true
      } catch {
        $clearSucceeded = $false
        $clearErr = $_.Exception.Message
      }

      $afterCount = -1
      try {
        $afterItems = @($shell.NameSpace(10).Items())
        $afterCount = $afterItems.Count
      } catch {
        $afterCount = -1
        if (-not $clearErr) { $clearErr = $_.Exception.Message }
      }

      @{
        clearExecuted = $clearExecuted
        clearSucceeded = $clearSucceeded
        beforeCount = $beforeCount
        beforeBytes = $beforeBytes
        afterCount = $afterCount
        error = $clearErr
      } | ConvertTo-Json -Compress
    } catch {
      @{
        clearExecuted = $false
        clearSucceeded = $false
        beforeCount = 0
        beforeBytes = 0
        afterCount = -1
        error = $_.Exception.Message
      } | ConvertTo-Json -Compress
    }
  `);

  if (!res.ok || !res.stdout) {
    return {
      emptied: false,
      freedBytes: 0,
      removedCount: 0,
      error: res.stderr || res.error || 'Could not empty Windows Recycle Bin.',
    };
  }

  try {
    const parsed = JSON.parse(res.stdout);
    return evaluateRecycleBinResult(parsed);
  } catch {
    return {
      emptied: false,
      freedBytes: 0,
      removedCount: 0,
      error: 'Unreadable response while emptying Windows Recycle Bin.',
    };
  }
}

function formatMB(bytes) {
  return Number((bytes / (1024 * 1024)).toFixed(1));
}

function formatMBLabel(mb) {
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

function isScanCancelled(scanId) {
  return cancelledScanIds.has(scanId) || activeScanId !== scanId;
}

function getScheduledHistoryPath() {
  return path.join(app.getPath('userData'), 'scheduled-history.json');
}

function readScheduledHistory() {
  try {
    const file = getScheduledHistoryPath();
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function appendScheduledHistory(entry) {
  try {
    const file = getScheduledHistoryPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const existing = readScheduledHistory();
    const updated = [entry, ...existing].slice(0, 25);
    fs.writeFileSync(file, JSON.stringify(updated, null, 2), 'utf8');
  } catch {
    // Non-fatal persistence error
  }
}

async function queryTaskSchedulerState() {
  if (!IS_WIN) {
    return { exists: false, schedule: null };
  }
  const res = await runCommand('schtasks.exe', ['/Query', '/TN', TASK_NAME, '/XML'], 10000);
  if (!res.ok || !res.stdout) {
    return { exists: false, schedule: null };
  }
  const parsed = parseTaskSchedulerXml(res.stdout);
  if (!parsed) {
    return { exists: false, schedule: null };
  }
  return { exists: true, schedule: parsed };
}

/**
 * Perform a full real Windows diagnostic scan across the 7 implemented modules.
 */
async function performSystemScan(scanId) {
  const hostname = os.hostname();
  const findingsByModule = {
    'accumulated-junk': [],
    'usability-issues': [],
    'windows-settings': [],
    'system-errors': [],
    'registry-errors': [],
    'browser-bottlenecks': [],
    'defender-firewall': [],
  };

  const moduleStatuses = {
    'accumulated-junk': 'scanned',
    'usability-issues': IS_WIN ? 'scanned' : 'unavailable',
    'windows-settings': IS_WIN ? 'scanned' : 'unavailable',
    'system-errors': IS_WIN ? 'scanned' : 'unavailable',
    'registry-errors': IS_WIN ? 'scanned' : 'unavailable',
    'browser-bottlenecks': 'scanned',
    'defender-firewall': IS_WIN ? 'scanned' : 'unavailable',
  };

  const moduleNotes = {};

  const snapshot = {
    scanId,
    createdAt: Date.now(),
    userTempRoot: os.tmpdir(),
    crashRoots: [],
    browserRoots: [],
    pending: {
      userTempFiles: [],
      crashFiles: [],
      browserFiles: [],
    },
    recycleBinBytes: 0,
    recycleBinCount: 0,
    brokenShortcuts: [],
    invalidRunKeys: [],
  };

  // 1. User Temp Directory (%TEMP%)
  const userTempDir = os.tmpdir();
  const userTemp = measureDirectoryWithFiles(userTempDir, MAX_SCAN_ENTRIES_PER_ROOT);
  if (isScanCancelled(scanId)) return null;

  snapshot.pending.userTempFiles = userTemp.filePaths;
  if (userTemp.blockedRoot) {
    moduleNotes['accumulated-junk'] =
      'Skipped user temp folder because a symbolic link or NTFS junction was detected on its path.';
  }
  const userTempMB = formatMB(userTemp.bytes);
  if (userTemp.files > 0 && userTempMB >= 0.5) {
    findingsByModule['accumulated-junk'].push({
      id: 'win-user-temp',
      label: 'Windows User Temporary Files',
      location: userTempDir,
      detail: `${userTemp.files.toLocaleString()}${userTemp.capHit ? '+' : ''} enumerated temporary files on ${hostname}.${userTemp.capHit ? ` Capped at ${MAX_SCAN_ENTRIES_PER_ROOT.toLocaleString()} files for safety; only listed files are cleaned.` : ''}`,
      sizeMB: userTempMB,
      impactLabel: `${formatMBLabel(userTempMB)} reclaimable${userTemp.capHit ? ' (capped)' : ''}`,
      severity: userTempMB >= 250 ? 'high' : userTempMB >= 50 ? 'medium' : 'low',
      selected: true,
      resolved: false,
      capHit: userTemp.capHit,
    });
  }

  // 2. Crash Dumps & C:\Windows\Temp
  const crashDirs = getCrashDumpDirs();
  const crashMeasure = measureDirectoriesWithFiles(crashDirs, MAX_SCAN_ENTRIES_PER_ROOT);
  if (isScanCancelled(scanId)) return null;

  snapshot.crashRoots = crashDirs;
  snapshot.pending.crashFiles = crashMeasure.filePaths;
  if (crashMeasure.blockedRoots.length > 0 && !moduleNotes['accumulated-junk']) {
    moduleNotes['accumulated-junk'] =
      'Skipped a redirected system temp or crash-dump folder for safety (junction/symlink detected).';
  }
  const crashMB = formatMB(crashMeasure.bytes);
  if (crashMeasure.files > 0 && crashMB >= 0.5) {
    findingsByModule['accumulated-junk'].push({
      id: 'win-crash-dumps',
      label: 'System Temp & Crash Dumps',
      location: crashDirs.join(' · '),
      detail: `${crashMeasure.files.toLocaleString()}${crashMeasure.capHit ? '+' : ''} system temp and crash dump files.${crashMeasure.capHit ? ` Capped at ${MAX_SCAN_ENTRIES_PER_ROOT.toLocaleString()} files per folder.` : ''}`,
      sizeMB: crashMB,
      impactLabel: `${formatMBLabel(crashMB)} reclaimable${crashMeasure.capHit ? ' (capped)' : ''}`,
      severity: crashMB >= 150 ? 'medium' : 'low',
      selected: true,
      resolved: false,
      capHit: crashMeasure.capHit,
    });
  }

  // 3. Browser Cache (Edge, Chrome, Brave)
  const browserDirs = getBrowserCacheDirs();
  const browserMeasure = measureDirectoriesWithFiles(browserDirs, MAX_SCAN_ENTRIES_PER_ROOT);
  if (isScanCancelled(scanId)) return null;

  snapshot.browserRoots = browserDirs;
  snapshot.pending.browserFiles = browserMeasure.filePaths;
  if (browserMeasure.blockedRoots.length > 0) {
    moduleNotes['browser-bottlenecks'] =
      'Skipped a redirected browser cache folder because a symbolic link or NTFS junction was detected.';
  }
  const browserMB = formatMB(browserMeasure.bytes);
  if (browserMeasure.files > 0 && browserMB >= 1) {
    findingsByModule['browser-bottlenecks'].push({
      id: 'win-browser-cache',
      label: 'Browser Disk & Code Caches',
      location: 'Edge / Chrome / Brave Local Cache',
      detail: `${browserMeasure.files.toLocaleString()}${browserMeasure.capHit ? '+' : ''} cached browser assets across installed Chromium browsers.`,
      sizeMB: browserMB,
      impactLabel: `${formatMBLabel(browserMB)} reclaimable${browserMeasure.capHit ? ' (capped)' : ''}`,
      severity: browserMB >= 300 ? 'high' : browserMB >= 80 ? 'medium' : 'low',
      selected: true,
      resolved: false,
      capHit: browserMeasure.capHit,
    });
  }

  let filesInspected = userTemp.files + crashMeasure.files + browserMeasure.files;

  if (IS_WIN) {
    const psAuditScript = `
      $result = @{}

      # 1. Recycle Bin
      try {
        $shell = New-Object -ComObject Shell.Application
        $bin = $shell.NameSpace(10)
        $items = @($bin.Items())
        $binBytes = [int64]0
        foreach ($it in $items) { $binBytes += [int64]$it.Size }
        $result.recycleOk = $true
        $result.recycleCount = $items.Count
        $result.recycleBytes = $binBytes
        $result.recycleMB = [math]::Round($binBytes / 1MB, 1)
      } catch {
        $result.recycleOk = $false
        $result.recycleCount = 0
        $result.recycleBytes = 0
        $result.recycleMB = 0
      }

      # 2. Broken Desktop & Start Menu shortcuts (skip reparse points & non-fixed/offline drives)
      $broken = @()
      $shortcutCount = 0
      $shortcutOk = $false
      try {
        $wsh = New-Object -ComObject WScript.Shell
        $roots = @(
          [Environment]::GetFolderPath('Desktop'),
          [Environment]::GetFolderPath('StartMenu')
        ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
        foreach ($root in $roots) {
          $rootNorm = [System.IO.Path]::GetFullPath($root).TrimEnd('\\') + '\\'
          $queue = New-Object System.Collections.Generic.Queue[string]
          $queue.Enqueue($root)
          while ($queue.Count -gt 0 -and $shortcutCount -lt 250) {
            $curr = $queue.Dequeue()
            try {
              foreach ($dir in [System.IO.Directory]::GetDirectories($curr)) {
                $attr = [System.IO.File]::GetAttributes($dir)
                if (($attr -band [System.IO.FileAttributes]::ReparsePoint) -eq 0) {
                  $queue.Enqueue($dir)
                }
              }
              foreach ($file in [System.IO.Directory]::GetFiles($curr, '*.lnk')) {
                if ($shortcutCount -ge 250) { break }
                $attr = [System.IO.File]::GetAttributes($file)
                if (($attr -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
                $fullFile = [System.IO.Path]::GetFullPath($file)
                if (-not $fullFile.StartsWith($rootNorm, [System.StringComparison]::OrdinalIgnoreCase)) { continue }
                $shortcutCount += 1
                try {
                  $sc = $wsh.CreateShortcut($fullFile)
                  $tp = [string]$sc.TargetPath
                  if ($tp -and ($tp -match '^[A-Za-z]:\\\\') -and (-not $tp.StartsWith('\\\\'))) {
                    $driveRoot = $tp.Substring(0, 3)
                    $di = New-Object System.IO.DriveInfo($driveRoot)
                    if ($di.IsReady -and ($di.DriveType -eq [System.IO.DriveType]::Fixed)) {
                      if (-not (Test-Path -LiteralPath $tp)) {
                        $broken += @{
                          shortcutPath = $fullFile
                          targetPath = $tp
                          rootDir = $root
                        }
                      }
                    }
                  }
                } catch {}
              }
            } catch {}
          }
        }
        $shortcutOk = $true
      } catch {
        $shortcutOk = $false
      }
      $result.shortcutOk = $shortcutOk
      $result.shortcutsInspected = $shortcutCount
      $result.brokenShortcuts = @($broken | Select-Object -First 25)

      # 3. Raw HKCU Run registry entries
      $runEntries = @()
      $runOk = $false
      try {
        $runPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
        if (Test-Path $runPath) {
          $props = Get-ItemProperty -Path $runPath -ErrorAction Stop
          foreach ($p in ($props.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' })) {
            $runEntries += @{ name = [string]$p.Name; value = [string]$p.Value }
          }
        }
        $runOk = $true
      } catch {
        $runOk = $false
      }
      $result.runOk = $runOk
      $result.runEntries = @($runEntries)

      # 4. Defender
      try {
        $mp = Get-MpComputerStatus -ErrorAction Stop
        $result.defenderQueried = $true
        $result.defenderEnabled = [bool]$mp.RealTimeProtectionEnabled
        $result.signatureAgeDays = [int]$mp.AntivirusSignatureAge
      } catch {
        $result.defenderQueried = $false
        $result.defenderError = $_.Exception.Message
      }

      # 5. Firewall
      try {
        $profiles = @(Get-NetFirewallProfile -ErrorAction Stop)
        $fwDisabled = @($profiles | Where-Object { -not $_.Enabled } | Select-Object -ExpandProperty Name)
        $result.firewallQueried = $true
        $result.fwDisabled = @($fwDisabled)
      } catch {
        $result.firewallQueried = $false
        $result.firewallError = $_.Exception.Message
      }

      # 6. System Critical/Error Event Logs in last 24h
      try {
        $since = (Get-Date).AddHours(-24)
        $evts = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; Level = 1,2; StartTime = $since } -MaxEvents 25 -ErrorAction Stop)
        $result.eventsQueried = $true
        $result.sysErrorCount = $evts.Count
      } catch {
        if ($_.Exception.Message -like '*No events were found*') {
          $result.eventsQueried = $true
          $result.sysErrorCount = 0
        } else {
          $result.eventsQueried = $false
          $result.sysErrorCount = 0
        }
      }

      # 7. Pending Windows Update Reboot
      try {
        $result.pendingRebootQueried = $true
        $result.pendingReboot = (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired')
      } catch {
        $result.pendingRebootQueried = $false
        $result.pendingReboot = $false
      }

      $result | ConvertTo-Json -Depth 4 -Compress
    `;

    const psRes = await runPowerShell(psAuditScript, 35000);
    if (isScanCancelled(scanId)) return null;

    if (psRes.ok && psRes.stdout) {
      try {
        const audit = JSON.parse(psRes.stdout);
        filesInspected += Number(audit.shortcutsInspected || 0);

        // Recycle Bin
        if (audit.recycleOk && Number(audit.recycleCount || 0) > 0) {
          const recBytes = Number(audit.recycleBytes || 0);
          const recMB = Number(audit.recycleMB || formatMB(recBytes));
          snapshot.recycleBinBytes = recBytes;
          snapshot.recycleBinCount = Number(audit.recycleCount || 0);
          findingsByModule['accumulated-junk'].push({
            id: 'win-recycle-bin',
            label: 'Windows Recycle Bin Items',
            location: 'C:\\$Recycle.Bin',
            detail: `${audit.recycleCount} deleted item${audit.recycleCount === 1 ? '' : 's'} occupying disk space (emptying clears the entire current Recycle Bin).`,
            sizeMB: recMB,
            impactLabel: recMB > 0 ? `${formatMBLabel(recMB)} reclaimable` : `${audit.recycleCount} items`,
            severity: recMB >= 500 ? 'high' : 'low',
            selected: true,
            resolved: false,
          });
        }

        // Broken Shortcuts
        if (!audit.shortcutOk) {
          moduleStatuses['usability-issues'] = 'unavailable';
          moduleNotes['usability-issues'] = 'Could not read Desktop/Start Menu shortcuts.';
        } else {
          const brokenList = Array.isArray(audit.brokenShortcuts)
            ? audit.brokenShortcuts
            : audit.brokenShortcuts
              ? [audit.brokenShortcuts]
              : [];
          if (brokenList.length > 0) {
            snapshot.brokenShortcuts = brokenList;
            findingsByModule['usability-issues'].push({
              id: 'win-broken-shortcuts',
              label: 'Broken Desktop & Start Menu Shortcuts',
              location: brokenList[0].shortcutPath || 'Desktop / Start Menu',
              detail: `${brokenList.length} verified shortcut${brokenList.length === 1 ? '' : 's'} on fixed local drives point to missing targets.`,
              impactLabel: `${brokenList.length} broken ${brokenList.length === 1 ? 'link' : 'links'}`,
              severity: 'low',
              selected: true,
              resolved: false,
            });
          }
        }

        // Invalid HKCU Run Registry Entries
        if (!audit.runOk) {
          moduleStatuses['registry-errors'] = 'unavailable';
          moduleNotes['registry-errors'] = 'Could not read HKCU Run registry key.';
        } else {
          const rawEntries = Array.isArray(audit.runEntries)
            ? audit.runEntries
            : audit.runEntries
              ? [audit.runEntries]
              : [];
          filesInspected += rawEntries.length;

          const orphaned = [];
          for (const entry of rawEntries) {
            if (!entry || typeof entry.name !== 'string') continue;
            const parsed = resolveRunCommandExecutable(entry.value, {
              env: process.env,
              fileExists: (p) => {
                try {
                  return fs.existsSync(p) && fs.statSync(p).isFile();
                } catch {
                  return false;
                }
              },
            });
            if (parsed.isOrphaned && parsed.resolvedPath) {
              orphaned.push({
                name: entry.name,
                rawValue: String(entry.value || ''),
                resolvedPath: parsed.resolvedPath,
              });
            }
          }

          if (orphaned.length > 0) {
            snapshot.invalidRunKeys = orphaned;
            findingsByModule['registry-errors'].push({
              id: 'win-invalid-run-keys',
              label: 'Orphaned Startup Registry Entries',
              location: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
              detail: `${orphaned.length} startup registry entry${orphaned.length === 1 ? '' : 'ies'} reference missing executables (${orphaned
                .map((k) => k.name)
                .slice(0, 3)
                .join(', ')}).`,
              impactLabel: `${orphaned.length} invalid ${orphaned.length === 1 ? 'key' : 'keys'}`,
              severity: 'medium',
              selected: true,
              resolved: false,
            });
          }
        }

        // Pending Reboot
        if (!audit.pendingRebootQueried) {
          moduleStatuses['windows-settings'] = 'unavailable';
        } else if (audit.pendingReboot) {
          findingsByModule['windows-settings'].push({
            id: 'win-pending-reboot',
            label: 'Windows Update Restart Pending',
            location: 'Windows Update Service',
            detail: 'Restart Windows when convenient to finish installing pending OS patches.',
            impactLabel: 'Manual restart recommended',
            severity: 'medium',
            selected: false,
            resolved: false,
          });
        }

        // System Errors
        if (!audit.eventsQueried) {
          moduleStatuses['system-errors'] = 'unavailable';
          moduleNotes['system-errors'] = 'System Event Log could not be read under current permissions.';
        } else if (Number(audit.sysErrorCount || 0) >= 5) {
          findingsByModule['system-errors'].push({
            id: 'win-event-errors',
            label: 'Recent Windows System Event Errors',
            location: 'Event Viewer · System Log (Last 24h)',
            detail: `${audit.sysErrorCount} critical/error system events logged in the past 24 hours.`,
            impactLabel: `${audit.sysErrorCount} logged events`,
            severity: audit.sysErrorCount >= 15 ? 'high' : 'medium',
            selected: false,
            resolved: false,
          });
        }

        // Defender & Firewall
        const defenderOk = Boolean(audit.defenderQueried);
        const firewallOk = Boolean(audit.firewallQueried);
        if (!defenderOk || !firewallOk) {
          moduleStatuses['defender-firewall'] = 'unavailable';
          const missingParts = [];
          if (!defenderOk) missingParts.push('Windows Defender');
          if (!firewallOk) missingParts.push('Windows Firewall');
          moduleNotes['defender-firewall'] = `Status unavailable — could not query ${missingParts.join(' and ')} on this system.`;
        }

        if (defenderOk && audit.defenderEnabled === false) {
          findingsByModule['defender-firewall'].push({
            id: 'win-defender-off',
            label: 'Windows Defender Real-Time Protection Disabled',
            location: 'Windows Security · Virus & Threat Protection',
            detail: 'Real-time malware monitoring is currently turned off.',
            impactLabel: 'High security risk',
            severity: 'high',
            selected: false,
            resolved: false,
          });
        }
        if (defenderOk && Number(audit.signatureAgeDays || 0) >= 3) {
          findingsByModule['defender-firewall'].push({
            id: 'win-defender-update',
            label: 'Outdated Windows Defender Definitions',
            location: 'Windows Defender Antivirus',
            detail: `Virus definitions are ${audit.signatureAgeDays} days old.`,
            impactLabel: 'Update definitions',
            severity: 'medium',
            selected: true,
            resolved: false,
          });
        }
        if (firewallOk) {
          const fwDisabled = Array.isArray(audit.fwDisabled)
            ? audit.fwDisabled
            : audit.fwDisabled
              ? [audit.fwDisabled]
              : [];
          if (fwDisabled.length > 0) {
            findingsByModule['defender-firewall'].push({
              id: 'win-firewall-off',
              label: 'Windows Firewall Profile Disabled',
              location: `Firewall Profiles: ${fwDisabled.join(', ')}`,
              detail: `Inbound firewall protection is off for: ${fwDisabled.join(', ')}.`,
              impactLabel: 'Security attention',
              severity: 'high',
              selected: false,
              resolved: false,
            });
          }
        }
      } catch {
        moduleStatuses['usability-issues'] = 'unavailable';
        moduleStatuses['windows-settings'] = 'unavailable';
        moduleStatuses['system-errors'] = 'unavailable';
        moduleStatuses['registry-errors'] = 'unavailable';
        moduleStatuses['defender-firewall'] = 'unavailable';
        moduleNotes['defender-firewall'] = 'Windows PowerShell audit returned unreadable output.';
      }
    } else {
      moduleStatuses['usability-issues'] = 'unavailable';
      moduleStatuses['windows-settings'] = 'unavailable';
      moduleStatuses['system-errors'] = 'unavailable';
      moduleStatuses['registry-errors'] = 'unavailable';
      moduleStatuses['defender-firewall'] = 'unavailable';
      moduleNotes['defender-firewall'] = 'Windows PowerShell security query could not complete.';
    }
  }

  if (isScanCancelled(scanId)) {
    return null;
  }

  scanSnapshots.set(scanId, Object.freeze(snapshot));
  latestScanId = scanId;
  if (scanSnapshots.size > 5) {
    const oldestKey = scanSnapshots.keys().next().value;
    if (oldestKey !== scanId) scanSnapshots.delete(oldestKey);
  }

  return {
    scanId,
    platform: process.platform,
    hostname,
    filesInspected,
    findingsByModule,
    moduleStatuses,
    moduleNotes,
  };
}

/**
 * Item 4 fix: Headless `--scheduled-scan` CLI launch with fail-closed AC power gate.
 */
async function runScheduledScanHeadless() {
  const startedAt = new Date().toISOString();
  try {
    const taskState = await queryTaskSchedulerState();
    const powerPolicy = resolveHeadlessPowerRequirement(taskState);

    if (IS_WIN && powerPolicy.requireAcPower) {
      const powerRes = await runPowerShell(
        `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus`,
        8000
      );
      const powerDecision = shouldRunOnCurrentPower(true, powerRes);
      if (!powerDecision.allow) {
        appendScheduledHistory({
          timestamp: startedAt,
          status: powerDecision.status,
          issuesFound: 0,
          filesInspected: 0,
          note:
            powerDecision.status === 'skipped-on-battery'
              ? powerPolicy.scheduleReadable
                ? 'Skipped scheduled scan because PC was running on battery power.'
                : 'Skipped scheduled scan because schedule XML could not be verified and PC was running on battery power.'
              : powerPolicy.scheduleReadable
                ? 'Skipped scheduled scan because AC power status could not be verified.'
                : 'Skipped scheduled scan because neither schedule XML nor AC power status could be verified.',
        });
        return;
      }
    }

    const scanId = nextScanSeq++;
    activeScanId = scanId;
    activeOperation = 'scanning';
    const result = await performSystemScan(scanId);
    activeOperation = 'idle';
    activeScanId = null;

    const totalIssues = result
      ? Object.values(result.findingsByModule).reduce((sum, list) => sum + list.length, 0)
      : 0;

    appendScheduledHistory({
      timestamp: startedAt,
      status: result ? 'completed' : 'failed',
      issuesFound: totalIssues,
      filesInspected: result?.filesInspected || 0,
      note: result
        ? `Scheduled scan inspected ${result.filesInspected.toLocaleString()} items and found ${totalIssues} finding${totalIssues === 1 ? '' : 's'}.`
        : 'Scheduled scan did not complete.',
    });
  } catch (err) {
    appendScheduledHistory({
      timestamp: startedAt,
      status: 'failed',
      issuesFound: 0,
      filesInspected: 0,
      note: err instanceof Error ? err.message : 'Scheduled scan failed.',
    });
  }
}

function resolveAppIconPath() {
  const packagedIcoPath = process.resourcesPath
    ? path.join(process.resourcesPath, 'icon.ico')
    : '';
  const icoPath = path.join(__dirname, '..', 'build', 'icon.ico');
  const fallbackIcon = path.join(
    __dirname,
    '..',
    'src',
    'assets',
    'images',
    'corepulse_app_icon_1797490224351.jpg'
  );
  if (packagedIcoPath && fs.existsSync(packagedIcoPath)) return packagedIcoPath;
  if (fs.existsSync(icoPath)) return icoPath;
  if (fs.existsSync(fallbackIcon)) return fallbackIcon;
  return undefined;
}

function getProfileTrayStatePath() {
  try {
    return path.join(app.getPath('userData'), 'profile-tray-state.json');
  } catch {
    return path.join(os.tmpdir(), 'corepulse-profile-tray-state.json');
  }
}

function createDefaultCustomLeversMap() {
  const map = {};
  for (const id of PROFILE_IDS) {
    map[id] = cloneDefaultLevers(id);
  }
  return map;
}

function loadProfileTrayState() {
  if (cachedProfileTrayState) return cachedProfileTrayState;
  const fallback = {
    activeProfileId: null,
    customLevers: createDefaultCustomLeversMap(),
    baseline: null,
    minimizeToTrayOnClose: true,
    hasShownTrayHint: false,
  };
  try {
    const file = getProfileTrayStatePath();
    if (!fs.existsSync(file)) {
      cachedProfileTrayState = fallback;
      return cachedProfileTrayState;
    }
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const customLevers = createDefaultCustomLeversMap();
    if (parsed && parsed.customLevers && typeof parsed.customLevers === 'object') {
      for (const id of PROFILE_IDS) {
        if (parsed.customLevers[id]) {
          customLevers[id] = sanitizeProfileLevers(id, parsed.customLevers[id]);
        }
      }
    }
    cachedProfileTrayState = {
      activeProfileId: isValidProfileId(parsed?.activeProfileId) ? parsed.activeProfileId : null,
      customLevers,
      baseline: parsed?.baseline && typeof parsed.baseline === 'object' ? parsed.baseline : null,
      minimizeToTrayOnClose:
        typeof parsed?.minimizeToTrayOnClose === 'boolean' ? parsed.minimizeToTrayOnClose : true,
      hasShownTrayHint: Boolean(parsed?.hasShownTrayHint),
    };
    return cachedProfileTrayState;
  } catch {
    cachedProfileTrayState = fallback;
    return cachedProfileTrayState;
  }
}

function saveProfileTrayState(nextState) {
  cachedProfileTrayState = nextState;
  try {
    const file = getProfileTrayStatePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(nextState, null, 2), 'utf8');
  } catch {
    // Non-fatal persistence failure
  }
}

function notifyRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
    try {
      mainWindow.webContents.send(channel, payload);
    } catch {
      // Renderer may be reloading or closing
    }
  }
}

function showTrayNotification(title, body) {
  try {
    if (IS_WIN && appTray && !appTray.isDestroyed()) {
      appTray.displayBalloon({
        title,
        content: body,
        noSound: true,
      });
      return;
    }
    if (Notification.isSupported()) {
      const note = new Notification({ title, body, silent: true });
      note.show();
    }
  } catch {
    // Notifications are best-effort
  }
}

function showMainWindow(options = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();

  if (options.section || options.triggerScan) {
    const payload = {
      section: options.section || 'overview',
      triggerScan: Boolean(options.triggerScan),
    };
    if (mainWindow.webContents.isLoading()) {
      mainWindow.webContents.once('did-finish-load', () => {
        notifyRenderer('corepulse:tray-navigate', payload);
      });
    } else {
      notifyRenderer('corepulse:tray-navigate', payload);
    }
  }
}

function hideWindowToTray() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.hide();
  const state = loadProfileTrayState();
  if (!state.hasShownTrayHint) {
    saveProfileTrayState({ ...state, hasShownTrayHint: true });
    showTrayNotification(
      'CorePulse is running in the system tray',
      'Right-click the CorePulse tray icon to switch profiles, restore baseline, or quit.'
    );
  }
}

function destroyTray() {
  if (appTray && !appTray.isDestroyed()) {
    try {
      appTray.destroy();
    } catch {
      // Ignore tray teardown errors
    }
  }
  appTray = null;
}

function rebuildTrayMenu() {
  if (!appTray || appTray.isDestroyed()) return;
  const state = loadProfileTrayState();
  const activeLabel = state.activeProfileId
    ? `Active: ${PROFILE_META[state.activeProfileId].title}`
    : lastKnownPowerName
      ? `Windows Plan: ${lastKnownPowerName}`
      : 'Active: Original Baseline';

  const statusHeader = restoringBaseline
    ? 'Restoring Original Baseline...'
    : busyProfileId && isValidProfileId(busyProfileId)
      ? `Applying ${PROFILE_META[busyProfileId].title}...`
      : activeLabel;

  const profileMenuItems = PROFILE_IDS.map((id) => ({
    label: PROFILE_META[id].title,
    type: 'radio',
    checked: state.activeProfileId === id,
    enabled: !profileOpBusy,
    click: () => {
      executeOptimizationProfile(id, null, 'tray').catch(() => null);
    },
  }));

  const template = [
    { label: `CorePulse · ${statusHeader}`, enabled: false },
    {
      label: 'Open CorePulse',
      click: () => showMainWindow(),
    },
    { type: 'separator' },
    { label: 'Optimization Profiles', enabled: false },
    ...profileMenuItems,
    {
      label: 'Restore Original Baseline',
      enabled: Boolean(state.baseline) && !profileOpBusy,
      click: () => {
        executeRestoreProfileBaseline('tray').catch(() => null);
      },
    },
    { type: 'separator' },
    {
      label: 'Run Quick Scan',
      click: () => showMainWindow({ section: 'overview', triggerScan: true }),
    },
    {
      label: 'Open Live Monitor',
      click: () => showMainWindow({ section: 'monitor' }),
    },
    {
      label: 'Flush DNS Cache',
      enabled: !profileOpBusy,
      click: () => {
        executeQuickFlushDns('tray').catch(() => null);
      },
    },
    { type: 'separator' },
    {
      label: 'Keep in Tray on Close',
      type: 'checkbox',
      checked: state.minimizeToTrayOnClose,
      click: (menuItem) => {
        const next = {
          ...loadProfileTrayState(),
          minimizeToTrayOnClose: Boolean(menuItem.checked),
        };
        saveProfileTrayState(next);
        rebuildTrayMenu();
        notifyRenderer('corepulse:profile-state-changed', {
          source: 'tray',
          kind: 'tray-prefs',
          trayPrefs: { minimizeToTrayOnClose: next.minimizeToTrayOnClose },
        });
      },
    },
    {
      label: 'Quit CorePulse',
      click: () => {
        isQuitting = true;
        destroyTray();
        app.quit();
      },
    },
  ];

  appTray.setToolTip(
    buildTrayTooltip({
      busyProfileId,
      restoringBaseline,
      activeProfileId: state.activeProfileId,
      activePowerName: lastKnownPowerName,
    })
  );
  appTray.setContextMenu(Menu.buildFromTemplate(template));
}

function ensureSystemTray() {
  if (appTray && !appTray.isDestroyed()) {
    rebuildTrayMenu();
    return;
  }
  try {
    const iconPath = resolveAppIconPath();
    let trayImage = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
    if (!IS_WIN && !trayImage.isEmpty()) {
      trayImage = trayImage.resize({ width: 18, height: 18 });
    }
    appTray = new Tray(trayImage);
    appTray.on('click', () => showMainWindow());
    appTray.on('double-click', () => showMainWindow());
    rebuildTrayMenu();
  } catch {
    appTray = null;
  }
}

function createWindow() {
  const windowIcon = resolveAppIconPath();
  const indexHtmlPath = path.join(__dirname, '..', 'dist', 'index.html');
  const devServerUrl = process.env.VITE_DEV_SERVER_URL || '';

  const win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#0E1014',
    title: 'CorePulse Smart Performance',
    icon: windowIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow = win;

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const navOptions = { indexHtmlPath, devServerUrl };
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedNavigationUrl(targetUrl, navOptions)) {
      event.preventDefault();
    }
  });

  win.webContents.on('will-redirect', (event, targetUrl) => {
    if (!isAllowedNavigationUrl(targetUrl, navOptions)) {
      event.preventDefault();
    }
  });

  win.on('close', (event) => {
    const state = loadProfileTrayState();
    if (shouldHideWindowOnClose(state.minimizeToTrayOnClose, isQuitting)) {
      event.preventDefault();
      ensureSystemTray();
      hideWindowToTray();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  if (devServerUrl) {
    win.loadURL(devServerUrl);
  } else {
    win.loadFile(indexHtmlPath);
  }
}

// ============================================================================
// IPC: Windows Administrator Privilege Status & UAC Relaunch
// ============================================================================

ipcMain.handle('corepulse:get-privilege-status', async () => {
  if (IS_WIN) {
    isRunningAsAdmin = await checkIsWindowsAdmin();
  }
  return {
    isAdmin: isRunningAsAdmin,
    platform: process.platform,
  };
});

ipcMain.handle('corepulse:relaunch-as-admin', async () => {
  // Release single-instance lock before spawning elevated instance so it isn't blocked.
  app.releaseSingleInstanceLock();
  const res = await relaunchElevated();
  if (res.ok) {
    isQuitting = true;
    destroyTray();
    setTimeout(() => app.quit(), 150);
  } else {
    app.requestSingleInstanceLock();
  }
  return res;
});

// ============================================================================
// IPC: Diagnostic Scan & Cancellation
// ============================================================================

ipcMain.handle('corepulse:scan-system', async () => {
  if (activeOperation !== 'idle') {
    return {
      ok: false,
      busy: true,
      error:
        activeOperation === 'repairing'
          ? 'Cannot start a scan while a repair is currently running.'
          : 'A diagnostic scan is already in progress.',
    };
  }

  const scanId = nextScanSeq++;
  activeOperation = 'scanning';
  activeScanId = scanId;

  try {
    const result = await performSystemScan(scanId);
    if (!result || cancelledScanIds.has(scanId)) {
      return { ok: false, cancelled: true, scanId };
    }
    return { ok: true, ...result };
  } finally {
    if (activeScanId === scanId) {
      activeScanId = null;
      activeOperation = 'idle';
    }
    cancelledScanIds.delete(scanId);
  }
});

ipcMain.handle('corepulse:cancel-scan', async (_event, scanId) => {
  const targetId = typeof scanId === 'number' ? scanId : activeScanId;
  if (targetId !== null && targetId !== undefined) {
    cancelledScanIds.add(targetId);
    if (activeScanId === targetId) {
      activeScanId = null;
      activeOperation = 'idle';
    }
    return { ok: true, cancelledScanId: targetId };
  }
  return { ok: false };
});

// ============================================================================
// IPC: Per-Finding Repair Engine (Items 1, 2, 3 fixed)
// ============================================================================

ipcMain.handle('corepulse:apply-repair', async (_event, payload) => {
  if (activeOperation !== 'idle') {
    return {
      ok: false,
      busy: true,
      error:
        activeOperation === 'scanning'
          ? 'Wait for the active scan to finish or cancel it before repairing.'
          : 'A repair operation is already running.',
      fixedIds: [],
      skippedIds: [],
      partialResults: {},
      reclaimedMB: 0,
      removedFiles: 0,
      lockedFiles: 0,
      removedRunKeys: [],
    };
  }

  const findingIds = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.findingIds)
      ? payload.findingIds
      : [];
  const requestedScanId =
    !Array.isArray(payload) && typeof payload?.scanId === 'number' ? payload.scanId : latestScanId;

  const snapshot = requestedScanId ? scanSnapshots.get(requestedScanId) : null;
  if (!snapshot) {
    return {
      ok: false,
      error: 'No verified scan snapshot is available. Run a fresh scan before applying fixes.',
      fixedIds: [],
      skippedIds: [...findingIds],
      partialResults: {},
      reclaimedMB: 0,
      removedFiles: 0,
      lockedFiles: 0,
      removedRunKeys: [],
    };
  }

  activeOperation = 'repairing';

  const fixedIds = [];
  const skippedIds = [];
  const partialResults = {};
  const removedRunKeys = [];
  let totalReclaimedBytes = 0;
  let totalRemovedFiles = 0;
  let totalLockedFiles = 0;

  try {
    for (const id of findingIds) {
      if (id === 'win-user-temp') {
        const res = deleteEnumeratedFiles(snapshot.pending.userTempFiles, [snapshot.userTempRoot]);
        snapshot.pending.userTempFiles = res.remainingFiles;
        totalReclaimedBytes += res.freedBytes;
        totalRemovedFiles += res.removedFiles;
        totalLockedFiles += res.skippedFiles;
        const outcome = evaluateRepairOutcome('file-cleanup', {
          removedFiles: res.removedFiles,
          alreadyGoneFiles: res.alreadyGoneFiles,
          skippedFiles: res.skippedFiles,
        });
        if (outcome.fixed) {
          fixedIds.push(id);
        } else {
          skippedIds.push(id);
          if (outcome.partial) {
            partialResults[id] = { removed: res.removedFiles, skipped: res.skippedFiles };
          }
        }
      } else if (id === 'win-crash-dumps') {
        const res = deleteEnumeratedFiles(snapshot.pending.crashFiles, snapshot.crashRoots);
        snapshot.pending.crashFiles = res.remainingFiles;
        totalReclaimedBytes += res.freedBytes;
        totalRemovedFiles += res.removedFiles;
        totalLockedFiles += res.skippedFiles;
        const outcome = evaluateRepairOutcome('file-cleanup', {
          removedFiles: res.removedFiles,
          alreadyGoneFiles: res.alreadyGoneFiles,
          skippedFiles: res.skippedFiles,
        });
        if (outcome.fixed) {
          fixedIds.push(id);
        } else {
          skippedIds.push(id);
          if (outcome.partial) {
            partialResults[id] = { removed: res.removedFiles, skipped: res.skippedFiles };
          }
        }
      } else if (id === 'win-browser-cache') {
        const res = deleteEnumeratedFiles(snapshot.pending.browserFiles, snapshot.browserRoots);
        snapshot.pending.browserFiles = res.remainingFiles;
        totalReclaimedBytes += res.freedBytes;
        totalRemovedFiles += res.removedFiles;
        totalLockedFiles += res.skippedFiles;
        const outcome = evaluateRepairOutcome('file-cleanup', {
          removedFiles: res.removedFiles,
          alreadyGoneFiles: res.alreadyGoneFiles,
          skippedFiles: res.skippedFiles,
        });
        if (outcome.fixed) {
          fixedIds.push(id);
        } else {
          skippedIds.push(id);
          if (outcome.partial) {
            partialResults[id] = { removed: res.removedFiles, skipped: res.skippedFiles };
          }
        }
      } else if (id === 'win-recycle-bin' && IS_WIN) {
        // Re-measure live bin right before emptying, unconditionally clear, and count live freed bytes
        const binRes = await emptyLiveRecycleBin();
        const outcome = evaluateRepairOutcome('recycle-bin', { emptySucceeded: binRes.emptied });
        if (outcome.fixed) {
          totalReclaimedBytes += binRes.freedBytes;
          totalRemovedFiles += binRes.removedCount;
          fixedIds.push(id);
        } else {
          skippedIds.push(id);
        }
      } else if (id === 'win-broken-shortcuts') {
        // Re-verify live fixed-drive readiness + target absence + full-chain junction-free shortcut path
        let eligibleChecked = 0;
        let removedCount = 0;
        let noLongerBrokenCount = 0;
        let failedDeletes = 0;

        for (const item of snapshot.brokenShortcuts) {
          const shortcutPath = item?.shortcutPath;
          const rootDir = item?.rootDir;
          const targetPath = item?.targetPath;
          if (
            typeof shortcutPath !== 'string' ||
            !shortcutPath.toLowerCase().endsWith('.lnk') ||
            !targetPath ||
            typeof targetPath !== 'string'
          ) {
            continue;
          }

          eligibleChecked += 1;

          // Verify shortcut still sits canonically inside a safe, junction-free rootDir
          const shortcutCheck = verifyRealPathInsideRoot(shortcutPath, rootDir);
          if (!shortcutCheck.ok) {
            if (shortcutCheck.reason === 'already-gone') {
              noLongerBrokenCount += 1;
            } else {
              failedDeletes += 1;
            }
            continue;
          }

          // Re-check live DriveInfo.IsReady + Fixed drive + Test-Path before deleting!
          if (IS_WIN) {
            const driveCheckRes = await runPowerShell(
              `
                try {
                  $tp = $env:CP_TARGET_PATH
                  if (-not ($tp -match '^[A-Za-z]:\\\\') -or $tp.StartsWith('\\\\')) {
                    @{ driveReady = $false; targetExists = $false } | ConvertTo-Json -Compress
                  } else {
                    $di = New-Object System.IO.DriveInfo($tp.Substring(0, 3))
                    $ready = [bool]($di.IsReady -and ($di.DriveType -eq [System.IO.DriveType]::Fixed))
                    $exists = $false
                    if ($ready) { $exists = [bool](Test-Path -LiteralPath $tp) }
                    @{ driveReady = $ready; targetExists = $exists } | ConvertTo-Json -Compress
                  }
                } catch {
                  @{ driveReady = $false; targetExists = $false } | ConvertTo-Json -Compress
                }
              `,
              8000,
              { CP_TARGET_PATH: targetPath }
            );

            let liveTarget = { driveReady: false, targetExists: false };
            try {
              liveTarget = JSON.parse(driveCheckRes.stdout || '{}');
            } catch {
              liveTarget = { driveReady: false, targetExists: false };
            }

            if (!liveTarget.driveReady) {
              // Target drive went offline or could not be verified -> NEVER delete shortcut
              failedDeletes += 1;
              continue;
            }
            if (liveTarget.targetExists) {
              // Target now exists again -> keep shortcut, count as no longer broken
              noLongerBrokenCount += 1;
              continue;
            }
          } else if (fs.existsSync(targetPath)) {
            noLongerBrokenCount += 1;
            continue;
          }

          try {
            await shell.trashItem(shortcutPath);
            removedCount += 1;
            totalRemovedFiles += 1;
          } catch {
            try {
              fs.unlinkSync(shortcutPath);
              removedCount += 1;
              totalRemovedFiles += 1;
            } catch {
              failedDeletes += 1;
              totalLockedFiles += 1;
            }
          }
        }

        const outcome = evaluateRepairOutcome('broken-shortcuts', {
          eligibleChecked,
          removedCount,
          noLongerBrokenCount,
          failedDeletes,
        });
        if (outcome.fixed) fixedIds.push(id);
        else skippedIds.push(id);
      } else if (id === 'win-invalid-run-keys' && IS_WIN) {
        const targets = snapshot.invalidRunKeys.filter(
          (item) => item && typeof item.name === 'string' && item.name.length > 0 && item.name.length <= 200
        );
        let verifiedAbsentCount = 0;

        for (const item of targets) {
          const readRes = await runPowerShell(
            `
              $p = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
              $n = $env:CP_KEY_NAME
              try {
                $v = Get-ItemPropertyValue -Path $p -Name $n -ErrorAction Stop
                @{ exists = $true; value = [string]$v } | ConvertTo-Json -Compress
              } catch {
                @{ exists = $false } | ConvertTo-Json -Compress
              }
            `,
            10000,
            { CP_KEY_NAME: item.name }
          );

          let currentState = { exists: false, value: '' };
          try {
            currentState = JSON.parse(readRes.stdout || '{}');
          } catch {
            continue;
          }

          if (!currentState.exists) {
            verifiedAbsentCount += 1;
            continue;
          }

          const recheck = resolveRunCommandExecutable(currentState.value, {
            env: process.env,
            fileExists: (p) => {
              try {
                return fs.existsSync(p) && fs.statSync(p).isFile();
              } catch {
                return false;
              }
            },
          });

          if (currentState.value !== item.rawValue || !recheck.isOrphaned) {
            continue;
          }

          const removeRes = await runPowerShell(
            `
              $p = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
              $n = $env:CP_KEY_NAME
              try {
                Remove-ItemProperty -Path $p -Name $n -ErrorAction Stop
                $stillThere = $true
                try {
                  $null = Get-ItemPropertyValue -Path $p -Name $n -ErrorAction Stop
                } catch {
                  $stillThere = $false
                }
                @{ removed = (-not $stillThere) } | ConvertTo-Json -Compress
              } catch {
                @{ removed = $false } | ConvertTo-Json -Compress
              }
            `,
            12000,
            { CP_KEY_NAME: item.name }
          );

          let removedVerified = false;
          try {
            removedVerified = Boolean(JSON.parse(removeRes.stdout || '{}').removed);
          } catch {
            removedVerified = false;
          }

          if (removedVerified) {
            verifiedAbsentCount += 1;
            removedRunKeys.push({
              name: item.name,
              command: currentState.value,
              resolvedPath: recheck.resolvedPath,
            });
          }
        }

        const outcome = evaluateRepairOutcome('invalid-run-keys', {
          targetCount: targets.length,
          verifiedAbsentCount,
        });
        if (outcome.fixed) fixedIds.push(id);
        else skippedIds.push(id);
      } else if (id === 'win-defender-update' && IS_WIN) {
        const res = await runPowerShell(
          `
            try {
              Update-MpSignature -ErrorAction Stop
              'OK'
            } catch {
              'FAIL'
            }
          `,
          45000
        );
        const outcome = evaluateRepairOutcome('defender-update', {
          updated: res.ok && res.stdout.includes('OK'),
        });
        if (outcome.fixed) fixedIds.push(id);
        else skippedIds.push(id);
      } else {
        skippedIds.push(id);
      }
    }

    return {
      ok: true,
      fixedIds,
      skippedIds,
      partialResults,
      reclaimedMB: formatMB(totalReclaimedBytes),
      removedFiles: totalRemovedFiles,
      lockedFiles: totalLockedFiles,
      removedRunKeys,
    };
  } finally {
    activeOperation = 'idle';
  }
});

// ============================================================================
// IPC: Startup Apps via Windows Native StartupApproved\Run
// ============================================================================

ipcMain.handle('corepulse:get-startup-apps', async () => {
  if (!IS_WIN) return null;

  const disabledHex = buildStartupApprovedBytes(false).toString('hex');

  const psScript = `
    $runPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
    $approvedPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
    $legacyPath = 'HKCU:\\Software\\CorePulse\\DisabledRun'

    function HexToBytes([string]$hex) {
      $bytes = New-Object byte[] ($hex.Length / 2)
      for ($i = 0; $i -lt $bytes.Length; $i++) {
        $bytes[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16)
      }
      return $bytes
    }

    try {
      if (Test-Path $legacyPath) {
        New-Item -Path $runPath -Force | Out-Null
        New-Item -Path $approvedPath -Force | Out-Null
        $legacyProps = Get-ItemProperty -Path $legacyPath -ErrorAction Stop
        $disabledBytes = HexToBytes $env:CP_DISABLED_HEX
        foreach ($lp in ($legacyProps.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' })) {
          try {
            $existing = $null
            try { $existing = Get-ItemPropertyValue -Path $runPath -Name $lp.Name -ErrorAction Stop } catch {}
            if (-not $existing) {
              Set-ItemProperty -Path $runPath -Name $lp.Name -Value ([string]$lp.Value) -ErrorAction Stop
            }
            $confirmed = Get-ItemPropertyValue -Path $runPath -Name $lp.Name -ErrorAction Stop
            if ($confirmed) {
              New-ItemProperty -Path $approvedPath -Name $lp.Name -PropertyType Binary -Value $disabledBytes -Force -ErrorAction Stop | Out-Null
              Remove-ItemProperty -Path $legacyPath -Name $lp.Name -ErrorAction SilentlyContinue
            }
          } catch {}
        }
      }
    } catch {}

    $approvedMap = @{}
    try {
      if (Test-Path $approvedPath) {
        $apProps = Get-ItemProperty -Path $approvedPath -ErrorAction Stop
        foreach ($ap in ($apProps.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' })) {
          if ($ap.Value -is [byte[]]) {
            $approvedMap[$ap.Name.ToLower()] = @($ap.Value | ForEach-Object { [int]$_ })
          }
        }
      }
    } catch {}

    $list = @()
    $seen = @{}
    try {
      if (Test-Path $runPath) {
        $props = Get-ItemProperty -Path $runPath -ErrorAction Stop
        foreach ($p in ($props.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' })) {
          $keyLower = $p.Name.ToLower()
          if ($seen.ContainsKey($keyLower)) { continue }
          $seen[$keyLower] = $true
          $bytes = $approvedMap[$keyLower]
          $list += @{
            id = "hkcu::$($p.Name)"
            name = [string]$p.Name
            command = [string]$p.Value
            publisher = 'Windows User Startup'
            category = 'Registry (HKCU\\Run)'
            approvedBytes = $bytes
          }
        }
      }
    } catch {}

    $list | ConvertTo-Json -Depth 4 -Compress
  `;

  const res = await runPowerShell(psScript, 15000, { CP_DISABLED_HEX: disabledHex });
  if (!res.ok || !res.stdout) return [];

  try {
    const parsed = JSON.parse(res.stdout);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const dedup = new Map();
    for (const item of items) {
      if (!item || typeof item.name !== 'string') continue;
      const key = item.name.toLowerCase();
      if (dedup.has(key)) continue;
      dedup.set(key, {
        id: item.id,
        name: item.name,
        command: item.command,
        publisher: item.publisher || 'Windows User Startup',
        category: item.category || 'Registry (HKCU\\Run)',
        impact: null,
        delaySeconds: null,
        enabled: isStartupApprovedEnabled(item.approvedBytes),
      });
    }
    return [...dedup.values()];
  } catch {
    return [];
  }
});

ipcMain.handle('corepulse:toggle-startup-app', async (_event, payload) => {
  if (!IS_WIN || !payload || typeof payload.name !== 'string' || !payload.name.trim()) {
    return { ok: false, error: 'Invalid startup entry name.' };
  }

  const enable = Boolean(payload.enable);
  const bytesHex = buildStartupApprovedBytes(enable).toString('hex');

  const psScript = `
    $runPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
    $approvedPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
    $name = $env:CP_KEY_NAME
    $hex = $env:CP_BYTES_HEX
    try {
      $null = Get-ItemPropertyValue -Path $runPath -Name $name -ErrorAction Stop
      New-Item -Path $approvedPath -Force | Out-Null
      $bytes = New-Object byte[] ($hex.Length / 2)
      for ($i = 0; $i -lt $bytes.Length; $i++) {
        $bytes[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16)
      }
      New-ItemProperty -Path $approvedPath -Name $name -PropertyType Binary -Value $bytes -Force -ErrorAction Stop | Out-Null
      'OK'
    } catch {
      "ERR:$($_.Exception.Message)"
    }
  `;

  const res = await runPowerShell(psScript, 12000, {
    CP_KEY_NAME: payload.name,
    CP_BYTES_HEX: bytesHex,
  });

  if (res.ok && res.stdout.includes('OK')) {
    return { ok: true, enabled: enable };
  }
  return {
    ok: false,
    error: res.stdout?.startsWith('ERR:') ? res.stdout.slice(4) : res.error || 'Could not update StartupApproved registry key.',
  };
});

ipcMain.handle('corepulse:restore-run-key', async (_event, payload) => {
  if (!IS_WIN || !payload || typeof payload.name !== 'string' || typeof payload.command !== 'string') {
    return { ok: false, error: 'Invalid startup key payload.' };
  }
  const psScript = `
    $dst = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
    try {
      New-Item -Path $dst -Force | Out-Null
      Set-ItemProperty -Path $dst -Name $env:CP_KEY_NAME -Value $env:CP_KEY_VALUE -ErrorAction Stop
      $verified = Get-ItemPropertyValue -Path $dst -Name $env:CP_KEY_NAME -ErrorAction Stop
      if ($verified -eq $env:CP_KEY_VALUE) { 'OK' } else { 'MISMATCH' }
    } catch {
      "ERR:$($_.Exception.Message)"
    }
  `;
  const res = await runPowerShell(psScript, 12000, {
    CP_KEY_NAME: payload.name,
    CP_KEY_VALUE: payload.command,
  });
  return { ok: res.ok && res.stdout.includes('OK') };
});

// ============================================================================
// IPC: Real Drive C:\ Breakdown & Strict Disk Cleanup (Items 2 & 3 fixed)
// ============================================================================

ipcMain.handle('corepulse:get-disk-info', async () => {
  if (!IS_WIN) return null;

  const userTempRoot = os.tmpdir();
  const crashRoots = getCrashDumpDirs();
  const browserRoots = getBrowserCacheDirs();

  const userTemp = measureDirectoryWithFiles(userTempRoot, MAX_SCAN_ENTRIES_PER_ROOT);
  const crashMeasure = measureDirectoriesWithFiles(crashRoots, MAX_SCAN_ENTRIES_PER_ROOT);
  const browserMeasure = measureDirectoriesWithFiles(browserRoots, MAX_SCAN_ENTRIES_PER_ROOT);

  diskSnapshotByTarget['f-temp-win'] = {
    files: [...userTemp.filePaths, ...crashMeasure.filePaths],
    roots: [userTempRoot, ...crashRoots],
    capHit: userTemp.capHit || crashMeasure.capHit,
  };
  diskSnapshotByTarget['f-temp-shader'] = {
    files: [...browserMeasure.filePaths],
    roots: [...browserRoots],
    capHit: browserMeasure.capHit,
  };

  const res = await runPowerShell(`
    try {
      $d = Get-PSDrive -Name C -ErrorAction Stop
      $binBytes = [int64]0
      $binCount = 0
      try {
        $shell = New-Object -ComObject Shell.Application
        $items = @($shell.NameSpace(10).Items())
        $binCount = $items.Count
        foreach ($it in $items) { $binBytes += [int64]$it.Size }
      } catch {}
      @{
        usedGB = [math]::Round($d.Used/1GB, 1)
        freeGB = [math]::Round($d.Free/1GB, 1)
        totalGB = [math]::Round(($d.Used + $d.Free)/1GB, 1)
        recycleBytes = $binBytes
        recycleCount = $binCount
        recycleGB = [math]::Round($binBytes/1GB, 2)
      } | ConvertTo-Json -Compress
    } catch {
      ''
    }
  `);

  if (!res.ok || !res.stdout) return null;
  try {
    const drive = JSON.parse(res.stdout);
    diskSnapshotByTarget['f-temp-recycle'] = {
      bytes: Number(drive.recycleBytes || 0),
      count: Number(drive.recycleCount || 0),
    };
    return {
      ...drive,
      userTempGB: Number((userTemp.bytes / 1024 ** 3).toFixed(2)),
      crashGB: Number((crashMeasure.bytes / 1024 ** 3).toFixed(2)),
      browserGB: Number((browserMeasure.bytes / 1024 ** 3).toFixed(2)),
      tempCapHit: userTemp.capHit || crashMeasure.capHit,
      browserCapHit: browserMeasure.capHit,
    };
  } catch {
    return null;
  }
});

ipcMain.handle('corepulse:clean-disk-target', async (_event, targetId) => {
  if (activeOperation !== 'idle') {
    return {
      ok: false,
      partial: false,
      error: 'Another scan or repair operation is currently running.',
      freedGB: 0,
      freedMB: 0,
      removedFiles: 0,
      skippedFiles: 0,
    };
  }

  activeOperation = 'repairing';
  let freedBytes = 0;
  let removedFiles = 0;
  let alreadyGoneFiles = 0;
  let skippedFiles = 0;
  let recycleEmptied = false;
  let recycleRequested = false;

  try {
    if (targetId === 'f-temp-win' || targetId === 'all') {
      const snap = diskSnapshotByTarget['f-temp-win'];
      const r = deleteEnumeratedFiles(snap.files, snap.roots);
      freedBytes += r.freedBytes;
      removedFiles += r.removedFiles;
      alreadyGoneFiles += r.alreadyGoneFiles;
      skippedFiles += r.skippedFiles;
      snap.files = r.remainingFiles;
    }

    if (targetId === 'f-temp-shader' || targetId === 'all') {
      const snap = diskSnapshotByTarget['f-temp-shader'];
      const r = deleteEnumeratedFiles(snap.files, snap.roots);
      freedBytes += r.freedBytes;
      removedFiles += r.removedFiles;
      alreadyGoneFiles += r.alreadyGoneFiles;
      skippedFiles += r.skippedFiles;
      snap.files = r.remainingFiles;
    }

    if ((targetId === 'f-temp-recycle' || targetId === 'all') && IS_WIN) {
      recycleRequested = true;
      const binRes = await emptyLiveRecycleBin();
      recycleEmptied = binRes.emptied;
      if (recycleEmptied) {
        freedBytes += binRes.freedBytes;
        removedFiles += binRes.removedCount;
        diskSnapshotByTarget['f-temp-recycle'] = { bytes: 0, count: 0 };
      }
    }

    const outcome = evaluateDiskCleanOutcome(targetId, {
      removedFiles,
      alreadyGoneFiles,
      skippedFiles,
      recycleRequested,
      recycleEmptied,
    });

    return {
      ok: outcome.ok,
      partial: outcome.partial,
      error: outcome.error,
      freedGB: Number((freedBytes / 1024 ** 3).toFixed(2)),
      freedMB: formatMB(freedBytes),
      removedFiles,
      skippedFiles,
    };
  } finally {
    activeOperation = 'idle';
  }
});

// ============================================================================
// IPC: Live Telemetry & Protected Process Management
// ============================================================================

ipcMain.handle('corepulse:get-telemetry', async () => {
  const sampleSeq = ++telemetrySampleSeq;
  const cpuSnapA = os.cpus();
  const cpuModel = (cpuSnapA[0]?.model || 'Windows Processor').replace(/\s+/g, ' ').trim();
  const cpuCores = cpuSnapA.length || 4;
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const memPercent = Math.round(((totalMem - freeMem) / totalMem) * 100);

  let diskMBs = 0;
  let networkMbps = 0;
  let topProcesses = [];
  const sampleNowMs = Date.now();

  if (IS_WIN) {
    const perfScript = `
      $diskBytes = 0
      try {
        $d = Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'" -ErrorAction Stop
        if ($d) { $diskBytes = [double]$d.DiskBytesPersec }
      } catch {}

      $netBytes = 0
      try {
        $nics = Get-CimInstance Win32_PerfFormattedData_Tcpip_NetworkInterface -ErrorAction Stop
        foreach ($n in $nics) { $netBytes += [double]$n.BytesTotalPersec }
      } catch {}

      $procs = @()
      try {
        $procs = @(Get-Process -ErrorAction SilentlyContinue | Sort-Object WorkingSet64 -Descending | Select-Object -First 12 Name,Id,@{Name="MemMB";Expression={[math]::Round($_.WorkingSet64/1MB)}},@{Name="CpuSec";Expression={if ($null -ne $_.CPU) { [math]::Round([double]$_.CPU, 3) } else { $null }}})
      } catch {}

      @{
        diskMBs = [math]::Round($diskBytes / 1MB, 1)
        networkMbps = [math]::Round(($netBytes * 8) / 1MB, 1)
        topProcesses = $procs
      } | ConvertTo-Json -Depth 3 -Compress
    `;

    const res = await runPowerShell(perfScript, 8000);
    if (res.ok && res.stdout) {
      try {
        const parsed = JSON.parse(res.stdout);
        diskMBs = Number(parsed.diskMBs) || 0;
        networkMbps = Number(parsed.networkMbps) || 0;
        const rawList = Array.isArray(parsed.topProcesses)
          ? parsed.topProcesses
          : parsed.topProcesses
            ? [parsed.topProcesses]
            : [];

        const elapsedSec =
          lastProcessCpuSample.timestampMs > 0
            ? (sampleNowMs - lastProcessCpuSample.timestampMs) / 1000
            : 0;

        const nextByPid = new Map();
        topProcesses = rawList.slice(0, 8).map((p) => {
          const pid = Number(p.Id);
          const name = String(p.Name || 'Unknown');
          const cpuSec = typeof p.CpuSec === 'number' ? p.CpuSec : null;
          const prev = lastProcessCpuSample.byPid.get(pid);
          const cpuPercent =
            prev && prev.name === name && cpuSec !== null
              ? computeProcessCpuPercent(prev.cpuSec, cpuSec, elapsedSec, cpuCores)
              : null;

          if (cpuSec !== null) {
            nextByPid.set(pid, { cpuSec, name });
          }

          return {
            Id: pid,
            Name: name,
            MemMB: Number(p.MemMB) || 0,
            CpuPercent: cpuPercent,
            protected: isProtectedProcess(name, pid),
          };
        });

        lastProcessCpuSample = {
          timestampMs: sampleNowMs,
          byPid: nextByPid,
        };
      } catch {
        topProcesses = [];
      }
    }
  } else {
    await sleep(120);
  }

  const cpuSnapB = os.cpus();
  const cpuPercent = computeSystemCpuPercent(cpuSnapA, cpuSnapB);

  return {
    sampleSeq,
    hostname: os.hostname(),
    cpuModel,
    cpuCores,
    cpu: cpuPercent,
    memory: memPercent,
    totalMemGB: Number((totalMem / 1024 ** 3).toFixed(1)),
    diskMBs,
    networkMbps,
    topProcesses,
  };
});

ipcMain.handle('corepulse:end-process', async (_event, payload) => {
  if (!IS_WIN || !payload) {
    return { ok: false, error: 'Process termination is only available on Windows.' };
  }

  const pid = Number.parseInt(String(payload.pid), 10);
  const expectedName = normalizeProcessName(payload.name);

  if (!Number.isInteger(pid) || pid <= 4) {
    return { ok: false, error: 'Protected Windows system PID cannot be terminated.' };
  }
  if (isProtectedProcess(expectedName, pid)) {
    return { ok: false, error: 'Protected Windows system process cannot be terminated.' };
  }

  const verifyRes = await runPowerShell(
    `
      try {
        $p = Get-Process -Id ([int]$env:CP_PID) -ErrorAction Stop
        @{ exists = $true; name = [string]$p.ProcessName } | ConvertTo-Json -Compress
      } catch {
        @{ exists = $false } | ConvertTo-Json -Compress
      }
    `,
    6000,
    { CP_PID: String(pid) }
  );

  let liveProc = { exists: false, name: '' };
  try {
    liveProc = JSON.parse(verifyRes.stdout || '{}');
  } catch {
    return { ok: false, error: 'Could not verify live process identity before termination.' };
  }

  if (!liveProc.exists) {
    return { ok: false, error: `Process PID ${pid} is no longer running.` };
  }

  const liveName = normalizeProcessName(liveProc.name);
  if (isProtectedProcess(liveName, pid)) {
    return { ok: false, error: `Refused: "${liveProc.name}" (PID ${pid}) is a protected Windows process.` };
  }
  if (expectedName && liveName !== expectedName) {
    return {
      ok: false,
      error: `Refused: PID ${pid} now belongs to "${liveProc.name}" instead of "${payload.name}".`,
    };
  }

  const res = await runCommand('taskkill.exe', ['/PID', String(pid), '/F'], 10000);
  return {
    ok: res.ok,
    error: res.ok ? null : res.stderr || res.error || 'Failed to terminate process.',
  };
});

// ============================================================================
// IPC: Windows Task Scheduler
// ============================================================================

ipcMain.handle('corepulse:get-schedule', async () => {
  const state = await queryTaskSchedulerState();
  return {
    ok: true,
    exists: state.exists,
    schedule: state.schedule,
  };
});

ipcMain.handle('corepulse:get-scheduled-history', async () => {
  return readScheduledHistory();
});

ipcMain.handle('corepulse:set-schedule', async (_event, schedule) => {
  if (!IS_WIN) {
    return { ok: false, error: 'Windows Task Scheduler is only available on Windows desktop.' };
  }

  if (!schedule || !schedule.enabled) {
    const existing = await queryTaskSchedulerState();
    if (!existing.exists) {
      return { ok: true, removed: true };
    }
    const delRes = await runCommand('schtasks.exe', ['/Delete', '/TN', TASK_NAME, '/F'], 12000);
    if (!delRes.ok) {
      return {
        ok: false,
        error: delRes.stderr || delRes.error || 'Could not remove Windows Task Scheduler job.',
      };
    }
    return { ok: true, removed: true };
  }

  isRunningAsAdmin = await checkIsWindowsAdmin();
  const xml = buildTaskSchedulerXml(schedule, process.execPath, {
    runHighest: isRunningAsAdmin,
  });
  const tempXmlPath = path.join(os.tmpdir(), `corepulse-task-${process.pid}-${Date.now()}.xml`);
  try {
    const bom = Buffer.from([0xff, 0xfe]);
    const body = Buffer.from(xml, 'utf16le');
    fs.writeFileSync(tempXmlPath, Buffer.concat([bom, body]));

    const createRes = await runCommand(
      'schtasks.exe',
      ['/Create', '/F', '/TN', TASK_NAME, '/XML', tempXmlPath],
      15000
    );

    if (!createRes.ok) {
      return {
        ok: false,
        error: createRes.stderr || createRes.error || 'Could not register Windows Task Scheduler job.',
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to create Task Scheduler XML.',
    };
  } finally {
    try {
      if (fs.existsSync(tempXmlPath)) fs.unlinkSync(tempXmlPath);
    } catch {
      // Ignore cleanup error
    }
  }
});

// ============================================================================
// IPC: Battery Health, Truthful Power Profiles (Item 5), & Large File Hunter
// ============================================================================

ipcMain.handle('corepulse:get-battery-health', async () => {
  if (!IS_WIN) return null;

  const psScript = `
    $res = @{ hasBattery = $false }
    try {
      $bat = Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($bat) {
        $res.hasBattery = $true
        $res.chargePercent = [int]$bat.EstimatedChargeRemaining
        $res.statusCode = [int]$bat.BatteryStatus
        $res.estimatedRunTimeMin = [int]$bat.EstimatedRunTime
        $res.name = [string]$bat.Name

        try {
          $static = Get-CimInstance -Namespace root\\wmi -ClassName BatteryStaticData -ErrorAction SilentlyContinue | Select-Object -First 1
          $full = Get-CimInstance -Namespace root\\wmi -ClassName BatteryFullChargedCapacity -ErrorAction SilentlyContinue | Select-Object -First 1
          $cycle = Get-CimInstance -Namespace root\\wmi -ClassName BatteryCycleCount -ErrorAction SilentlyContinue | Select-Object -First 1
          $status = Get-CimInstance -Namespace root\\wmi -ClassName BatteryStatus -ErrorAction SilentlyContinue | Select-Object -First 1

          if ($static -and $static.DesignedCapacity -gt 0) { $res.designCapacityMWh = [int]$static.DesignedCapacity }
          if ($full -and $full.FullChargedCapacity -gt 0) { $res.fullChargeCapacityMWh = [int]$full.FullChargedCapacity }
          if ($cycle) { $res.cycleCount = [int]$cycle.CycleCount }
          if ($status) {
            $res.dischargeRateMW = [int]$status.DischargeRate
            $res.charging = [bool]$status.Charging
            $res.powerOnline = [bool]$status.PowerOnline
          }
        } catch {}
      }
    } catch {}
    $res | ConvertTo-Json -Depth 3 -Compress
  `;

  const res = await runPowerShell(psScript, 15000);
  if (!res.ok || !res.stdout) return null;
  try {
    return JSON.parse(res.stdout);
  } catch {
    return null;
  }
});

// ============================================================================
// Activity-Based Optimization Profile Engine (Real Windows OS Levers + Baseline)
// ============================================================================

const GAME_MODE_REG_PATH = 'HKCU\\Software\\Microsoft\\GameBar';
const GAME_MODE_REG_VALUE = 'AutoGameModeEnabled';
const TRANSPARENCY_REG_PATH = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';
const TRANSPARENCY_REG_VALUE = 'EnableTransparency';

async function inspectProfileSystemState() {
  if (!IS_WIN) {
    return {
      ok: false,
      capturedAt: new Date().toISOString(),
      powerSchemeGuid: null,
      powerSchemeName: null,
      powerTarget: null,
      timeouts: {
        monitorAcMin: null,
        standbyAcMin: null,
        monitorDcMin: null,
        standbyDcMin: null,
      },
      gameMode: { exists: false, value: null },
      transparency: { exists: false, value: null },
      error: 'Live Windows profile telemetry requires the Windows desktop runtime.',
    };
  }

  const [schemeRes, videoRes, sleepRes, gameModeRes, transpRes] = await Promise.all([
    runCommand('powercfg.exe', ['/getactivescheme'], 8000),
    runCommand('powercfg.exe', ['/q', 'SCHEME_CURRENT', 'SUB_VIDEO', 'VIDEOIDLE'], 8000),
    runCommand('powercfg.exe', ['/q', 'SCHEME_CURRENT', 'SUB_SLEEP', 'STANDBYIDLE'], 8000),
    runCommand('reg.exe', ['query', GAME_MODE_REG_PATH, '/v', GAME_MODE_REG_VALUE], 6000),
    runCommand('reg.exe', ['query', TRANSPARENCY_REG_PATH, '/v', TRANSPARENCY_REG_VALUE], 6000),
  ]);

  const parsedScheme = schemeRes.ok ? parsePowercfgActiveScheme(schemeRes.stdout) : { guid: null, name: null, target: null };
  const video = videoRes.ok ? parsePowercfgTimeoutOutput(videoRes.stdout) : { acMin: null, dcMin: null };
  const sleep = sleepRes.ok ? parsePowercfgTimeoutOutput(sleepRes.stdout) : { acMin: null, dcMin: null };
  const gameMode = gameModeRes.ok
    ? parseRegDwordOutput(gameModeRes.stdout, GAME_MODE_REG_VALUE)
    : { exists: false, value: null };
  const transparency = transpRes.ok
    ? parseRegDwordOutput(transpRes.stdout, TRANSPARENCY_REG_VALUE)
    : { exists: false, value: null };

  if (parsedScheme.name) {
    lastKnownPowerName = parsedScheme.name;
  }

  return {
    ok: Boolean(parsedScheme.guid || video.acMin !== null || sleep.acMin !== null),
    capturedAt: new Date().toISOString(),
    powerSchemeGuid: parsedScheme.guid,
    powerSchemeName: parsedScheme.name,
    powerTarget: parsedScheme.target,
    timeouts: {
      monitorAcMin: video.acMin,
      standbyAcMin: sleep.acMin,
      monitorDcMin: video.dcMin,
      standbyDcMin: sleep.dcMin,
    },
    gameMode,
    transparency,
    error: schemeRes.ok ? null : schemeRes.stderr || schemeRes.error || 'Could not query active power scheme.',
  };
}

async function activatePowerSchemeGuid(guid, allowDuplicate = true) {
  if (!isValidPowerGuid(guid)) {
    return { ok: false, error: 'Invalid Windows power scheme GUID.' };
  }
  let res = await runCommand('powercfg.exe', ['/setactive', guid], 8000);
  if (!res.ok && allowDuplicate && guid.toLowerCase() !== POWER_GUIDS.balanced) {
    const dupRes = await runCommand('powercfg.exe', ['/duplicatescheme', guid], 8000);
    const createdGuid = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(dupRes.stdout || '')?.[1];
    if (createdGuid) {
      res = await runCommand('powercfg.exe', ['/setactive', createdGuid], 8000);
    }
  }
  return {
    ok: res.ok,
    error: res.ok
      ? null
      : res.stderr ||
        res.error ||
        'Windows could not activate the requested power scheme (Modern Standby firmware or permissions may restrict it).',
  };
}

async function applyRegDword(regPath, valueName, value) {
  const num = value === 0 ? '0' : '1';
  const res = await runCommand(
    'reg.exe',
    ['add', regPath, '/v', valueName, '/t', 'REG_DWORD', '/d', num, '/f'],
    6000
  );
  return {
    ok: res.ok,
    error: res.ok ? null : res.stderr || res.error || `Could not update ${valueName}.`,
  };
}

async function deleteRegValue(regPath, valueName) {
  const res = await runCommand('reg.exe', ['delete', regPath, '/v', valueName, '/f'], 6000);
  // If already absent, treat as cleanly restored
  const combined = `${res.stderr || ''} ${res.stdout || ''}`.toLowerCase();
  if (!res.ok && (combined.includes('unable to find') || combined.includes('cannot find'))) {
    return { ok: true, error: null };
  }
  return {
    ok: res.ok,
    error: res.ok ? null : res.stderr || res.error || `Could not remove ${valueName}.`,
  };
}

async function executeOptimizationProfile(profileId, requestedLevers = null, source = 'ui') {
  if (!IS_WIN) {
    return {
      ok: false,
      status: 'failed',
      profileId: null,
      steps: [],
      error: 'Activity optimization profiles require the Windows desktop app.',
    };
  }
  if (!isValidProfileId(profileId)) {
    return {
      ok: false,
      status: 'failed',
      profileId: null,
      steps: [],
      error: 'Unknown optimization profile ID.',
    };
  }
  if (profileOpBusy) {
    return {
      ok: false,
      busy: true,
      status: 'failed',
      profileId: null,
      steps: [],
      error: 'Another profile switch or baseline restore is already in progress.',
    };
  }

  profileOpBusy = true;
  busyProfileId = profileId;
  rebuildTrayMenu();

  try {
    const persisted = loadProfileTrayState();
    const levers = sanitizeProfileLevers(
      profileId,
      requestedLevers || persisted.customLevers[profileId]
    );

    // Persist any custom levers supplied along with activation
    const nextCustomLevers = {
      ...persisted.customLevers,
      [profileId]: levers,
    };

    // Capture pre-profile Windows baseline once before the first profile change
    let baseline = persisted.baseline;
    if (!baseline) {
      const liveBefore = await inspectProfileSystemState();
      if (liveBefore.ok) {
        baseline = liveBefore;
      }
    }

    const steps = [];

    // 1. Windows Power Plan (must execute BEFORE timeout changes so timeouts apply to active scheme)
    if (levers.powerPlan.enabled) {
      const targetGuid = POWER_GUIDS[levers.powerPlan.target];
      const planLabel =
        levers.powerPlan.target === 'high-performance'
          ? 'High Performance'
          : levers.powerPlan.target === 'power-saver'
            ? 'Power Saver'
            : 'Balanced';
      const powerRes = await activatePowerSchemeGuid(targetGuid, true);
      steps.push({
        lever: 'powerPlan',
        label: 'Windows Power Plan',
        status: powerRes.ok ? 'applied' : 'failed',
        detail: powerRes.ok ? `Activated ${planLabel} scheme.` : powerRes.error,
        reversible: true,
      });
    } else {
      steps.push({
        lever: 'powerPlan',
        label: 'Windows Power Plan',
        status: 'skipped',
        detail: 'Disabled in profile customization.',
        reversible: true,
      });
    }

    // 2. Display & Sleep Timeouts (AC & DC)
    if (levers.displaySleep.enabled) {
      const cmds = [
        ['monitor-timeout-ac', levers.displaySleep.monitorAcMin],
        ['standby-timeout-ac', levers.displaySleep.standbyAcMin],
        ['monitor-timeout-dc', levers.displaySleep.monitorDcMin],
        ['standby-timeout-dc', levers.displaySleep.standbyDcMin],
      ];
      const errors = [];
      for (const [setting, mins] of cmds) {
        const res = await runCommand('powercfg.exe', ['/change', setting, String(mins)], 8000);
        if (!res.ok) {
          errors.push(`${setting}: ${res.stderr || res.error || 'failed'}`);
        }
      }
      const fmtMin = (m) => (m === 0 ? 'Never' : `${m}m`);
      steps.push({
        lever: 'displaySleep',
        label: 'Display & Sleep Timeouts',
        status: errors.length === 0 ? 'applied' : 'failed',
        detail:
          errors.length === 0
            ? `AC ${fmtMin(levers.displaySleep.monitorAcMin)} / ${fmtMin(levers.displaySleep.standbyAcMin)} · DC ${fmtMin(levers.displaySleep.monitorDcMin)} / ${fmtMin(levers.displaySleep.standbyDcMin)}.`
            : `Failed to update timeouts (${errors[0]}).`,
        reversible: true,
      });
    } else {
      steps.push({
        lever: 'displaySleep',
        label: 'Display & Sleep Timeouts',
        status: 'skipped',
        detail: 'Disabled in profile customization.',
        reversible: true,
      });
    }

    // 3. Windows Game Mode (HKCU)
    if (levers.gameMode.enabled) {
      const gmRes = await applyRegDword(
        GAME_MODE_REG_PATH,
        GAME_MODE_REG_VALUE,
        levers.gameMode.value ? 1 : 0
      );
      steps.push({
        lever: 'gameMode',
        label: 'Windows Game Mode',
        status: gmRes.ok ? 'applied' : 'failed',
        detail: gmRes.ok
          ? `Game Mode ${levers.gameMode.value ? 'enabled' : 'disabled'} in HKCU.`
          : gmRes.error,
        reversible: true,
      });
    } else {
      steps.push({
        lever: 'gameMode',
        label: 'Windows Game Mode',
        status: 'skipped',
        detail: 'Disabled in profile customization.',
        reversible: true,
      });
    }

    // 4. Visual Transparency Effects (HKCU)
    if (levers.transparency.enabled) {
      const trRes = await applyRegDword(
        TRANSPARENCY_REG_PATH,
        TRANSPARENCY_REG_VALUE,
        levers.transparency.value ? 1 : 0
      );
      steps.push({
        lever: 'transparency',
        label: 'Visual Transparency',
        status: trRes.ok ? 'applied' : 'failed',
        detail: trRes.ok
          ? `Transparency effects ${levers.transparency.value ? 'enabled' : 'disabled'}.`
          : trRes.error,
        reversible: true,
      });
    } else {
      steps.push({
        lever: 'transparency',
        label: 'Visual Transparency',
        status: 'skipped',
        detail: 'Disabled in profile customization.',
        reversible: true,
      });
    }

    // 5. One-shot DNS Resolver Flush
    if (levers.flushDns.enabled) {
      const dnsRes = await runCommand('ipconfig.exe', ['/flushdns'], 8000);
      steps.push({
        lever: 'flushDns',
        label: 'DNS Resolver Cache Flush',
        status: dnsRes.ok ? 'applied' : 'failed',
        detail: dnsRes.ok
          ? 'Windows DNS resolver cache flushed (one-shot).'
          : dnsRes.stderr || dnsRes.error || 'ipconfig /flushdns failed.',
        reversible: false,
      });
    } else {
      steps.push({
        lever: 'flushDns',
        label: 'DNS Resolver Cache Flush',
        status: 'skipped',
        detail: 'Not enabled for this profile.',
        reversible: false,
      });
    }

    const summary = evaluateProfileApplyOutcome(steps);
    const currentState = await inspectProfileSystemState();

    const nextActiveProfileId =
      summary.appliedCount > 0 ? profileId : persisted.activeProfileId;

    const nextState = {
      ...persisted,
      activeProfileId: nextActiveProfileId,
      customLevers: nextCustomLevers,
      baseline: summary.appliedCount > 0 ? baseline : persisted.baseline,
    };
    saveProfileTrayState(nextState);

    const payload = {
      ok: summary.ok,
      status: summary.status,
      profileId,
      profileTitle: PROFILE_META[profileId].title,
      appliedCount: summary.appliedCount,
      failedCount: summary.failedCount,
      skippedCount: summary.skippedCount,
      steps,
      currentState,
      baseline: nextState.baseline,
      activeProfileId: nextState.activeProfileId,
      customLevers: nextState.customLevers,
      source,
      error:
        summary.status === 'failed'
          ? 'None of the enabled Windows levers could be applied.'
          : summary.status === 'partial'
            ? `${summary.appliedCount} levers applied, ${summary.failedCount} failed.`
            : summary.status === 'noop'
              ? 'All optimization levers are toggled off for this profile.'
              : null,
    };

    notifyRenderer('corepulse:profile-state-changed', {
      source,
      kind: 'profile-applied',
      result: payload,
    });

    if (source === 'tray') {
      const title =
        summary.status === 'applied'
          ? `${PROFILE_META[profileId].title} Active`
          : summary.status === 'partial'
            ? `${PROFILE_META[profileId].title} Partially Applied`
            : `Could not apply ${PROFILE_META[profileId].title}`;
      const body =
        summary.status === 'applied'
          ? `${summary.appliedCount} Windows optimization levers applied.`
          : payload.error || 'Check CorePulse Profiles for per-lever details.';
      showTrayNotification(title, body);
    }

    return payload;
  } finally {
    profileOpBusy = false;
    busyProfileId = null;
    rebuildTrayMenu();
  }
}

async function executeRestoreProfileBaseline(source = 'ui') {
  if (!IS_WIN) {
    return {
      ok: false,
      status: 'failed',
      steps: [],
      error: 'Baseline restore requires the Windows desktop app.',
    };
  }
  if (profileOpBusy) {
    return {
      ok: false,
      busy: true,
      status: 'failed',
      steps: [],
      error: 'Another profile switch or baseline restore is already in progress.',
    };
  }

  const persisted = loadProfileTrayState();
  if (!persisted.baseline) {
    return {
      ok: false,
      status: 'noop',
      steps: [],
      error: 'No pre-profile Windows baseline is currently stored.',
    };
  }

  profileOpBusy = true;
  restoringBaseline = true;
  rebuildTrayMenu();

  try {
    const ops = planBaselineRestoreSteps(persisted.baseline);
    const steps = [];

    for (const op of ops) {
      if (op.kind === 'power-guid') {
        const res = await activatePowerSchemeGuid(op.guid, false);
        steps.push({
          lever: op.lever,
          label: op.label,
          status: res.ok ? 'applied' : 'failed',
          detail: res.ok ? `Restored ${op.name}.` : res.error,
          reversible: true,
        });
      } else if (op.kind === 'power-timeout') {
        const res = await runCommand('powercfg.exe', ['/change', op.setting, String(op.minutes)], 8000);
        steps.push({
          lever: op.lever,
          label: op.label,
          status: res.ok ? 'applied' : 'failed',
          detail: res.ok
            ? `Restored to ${op.minutes === 0 ? 'Never' : `${op.minutes}m`}.`
            : res.stderr || res.error || `Could not restore ${op.setting}.`,
          reversible: true,
        });
      } else if (op.kind === 'reg-dword-set') {
        const res = await applyRegDword(op.regPath, op.valueName, op.value);
        steps.push({
          lever: op.lever,
          label: op.label,
          status: res.ok ? 'applied' : 'failed',
          detail: res.ok ? `Restored to ${op.value === 1 ? 'On' : 'Off'}.` : res.error,
          reversible: true,
        });
      } else if (op.kind === 'reg-dword-delete') {
        const res = await deleteRegValue(op.regPath, op.valueName);
        steps.push({
          lever: op.lever,
          label: op.label,
          status: res.ok ? 'applied' : 'failed',
          detail: res.ok ? 'Restored to original Windows default (key removed).' : res.error,
          reversible: true,
        });
      }
    }

    const summary = evaluateProfileApplyOutcome(steps);
    const currentState = await inspectProfileSystemState();

    // Clear stored baseline & active profile only when restoration completed with zero failures
    const nextState = {
      ...persisted,
      activeProfileId: summary.ok ? null : persisted.activeProfileId,
      baseline: summary.ok ? null : persisted.baseline,
    };
    saveProfileTrayState(nextState);

    const payload = {
      ok: summary.ok,
      status: summary.status,
      appliedCount: summary.appliedCount,
      failedCount: summary.failedCount,
      skippedCount: summary.skippedCount,
      steps,
      currentState,
      baseline: nextState.baseline,
      activeProfileId: nextState.activeProfileId,
      source,
      error: summary.ok
        ? null
        : summary.status === 'partial'
          ? `Partially restored baseline (${summary.appliedCount} restored, ${summary.failedCount} failed).`
          : 'Could not restore original Windows baseline.',
    };

    notifyRenderer('corepulse:profile-state-changed', {
      source,
      kind: 'baseline-restored',
      result: payload,
    });

    if (source === 'tray') {
      showTrayNotification(
        summary.ok ? 'Windows Baseline Restored' : 'Baseline Restore Incomplete',
        summary.ok
          ? `Restored ${summary.appliedCount} original Windows settings.`
          : payload.error || 'Open CorePulse to review restore details.'
      );
    }

    return payload;
  } finally {
    profileOpBusy = false;
    restoringBaseline = false;
    rebuildTrayMenu();
  }
}

async function executeQuickFlushDns(source = 'ui') {
  if (!IS_WIN) {
    return { ok: false, error: 'DNS flush requires the Windows desktop app.' };
  }
  const res = await runCommand('ipconfig.exe', ['/flushdns'], 8000);
  const payload = {
    ok: res.ok,
    error: res.ok ? null : res.stderr || res.error || 'Could not flush Windows DNS resolver cache.',
    source,
  };
  notifyRenderer('corepulse:profile-state-changed', {
    source,
    kind: 'dns-flushed',
    result: payload,
  });
  if (source === 'tray') {
    showTrayNotification(
      res.ok ? 'DNS Cache Flushed' : 'DNS Flush Failed',
      res.ok ? 'Windows DNS resolver cache cleared.' : payload.error
    );
  }
  return payload;
}

ipcMain.handle('corepulse:get-profile-workspace-state', async () => {
  const persisted = loadProfileTrayState();
  const currentState = await inspectProfileSystemState();
  rebuildTrayMenu();
  return {
    ok: true,
    currentState,
    activeProfileId: persisted.activeProfileId,
    customLevers: persisted.customLevers,
    baseline: persisted.baseline,
    trayPrefs: {
      minimizeToTrayOnClose: persisted.minimizeToTrayOnClose,
    },
  };
});

ipcMain.handle('corepulse:apply-optimization-profile', async (_event, payload) => {
  const profileId = payload && typeof payload === 'object' ? payload.profileId : payload;
  const levers = payload && typeof payload === 'object' ? payload.levers || null : null;
  return executeOptimizationProfile(profileId, levers, 'ui');
});

ipcMain.handle('corepulse:restore-profile-baseline', async () => {
  return executeRestoreProfileBaseline('ui');
});

ipcMain.handle('corepulse:save-profile-levers', async (_event, payload) => {
  const profileId = payload?.profileId;
  if (!isValidProfileId(profileId)) {
    return { ok: false, error: 'Unknown profile ID.' };
  }
  const persisted = loadProfileTrayState();
  const sanitized = sanitizeProfileLevers(profileId, payload?.levers);
  const nextState = {
    ...persisted,
    customLevers: {
      ...persisted.customLevers,
      [profileId]: sanitized,
    },
  };
  saveProfileTrayState(nextState);
  rebuildTrayMenu();
  return { ok: true, profileId, levers: sanitized, customLevers: nextState.customLevers };
});

ipcMain.handle('corepulse:reset-profile-levers', async (_event, payload) => {
  const profileId = payload?.profileId;
  if (!isValidProfileId(profileId)) {
    return { ok: false, error: 'Unknown profile ID.' };
  }
  const persisted = loadProfileTrayState();
  const defaults = cloneDefaultLevers(profileId);
  const nextState = {
    ...persisted,
    customLevers: {
      ...persisted.customLevers,
      [profileId]: defaults,
    },
  };
  saveProfileTrayState(nextState);
  rebuildTrayMenu();
  return { ok: true, profileId, levers: defaults, customLevers: nextState.customLevers };
});

ipcMain.handle('corepulse:set-tray-prefs', async (_event, payload) => {
  const persisted = loadProfileTrayState();
  const minimizeToTrayOnClose =
    typeof payload?.minimizeToTrayOnClose === 'boolean'
      ? payload.minimizeToTrayOnClose
      : persisted.minimizeToTrayOnClose;
  const nextState = { ...persisted, minimizeToTrayOnClose };
  saveProfileTrayState(nextState);
  rebuildTrayMenu();
  return { ok: true, trayPrefs: { minimizeToTrayOnClose } };
});

ipcMain.handle('corepulse:minimize-to-tray', async () => {
  ensureSystemTray();
  hideWindowToTray();
  return { ok: true };
});

ipcMain.handle('corepulse:flush-dns', async () => {
  return executeQuickFlushDns('ui');
});

// Legacy power-profile IPC retained for backwards compatibility
ipcMain.handle('corepulse:get-power-profile', async () => {
  const live = await inspectProfileSystemState();
  if (!live.ok || !live.powerSchemeGuid) {
    return {
      ok: false,
      activeGuid: null,
      profileId: null,
      label: 'Unavailable',
      error: live.error || 'Could not query active Windows power scheme.',
    };
  }
  let profileId = null;
  if (live.powerTarget === 'high-performance') profileId = 'gaming-boost';
  else if (live.powerTarget === 'power-saver') profileId = 'silent-battery';
  else if (live.powerTarget === 'balanced') profileId = 'balanced';
  return {
    ok: true,
    activeGuid: live.powerSchemeGuid,
    profileId,
    label: live.powerSchemeName || 'Custom Power Plan',
  };
});

ipcMain.handle('corepulse:apply-power-profile', async (_event, legacyId) => {
  const mappedId =
    legacyId === 'gaming-boost'
      ? 'gaming'
      : legacyId === 'silent-battery'
        ? 'battery'
        : 'work';
  const result = await executeOptimizationProfile(mappedId, null, 'ui');
  const dnsStep = Array.isArray(result.steps)
    ? result.steps.find((s) => s.lever === 'flushDns')
    : null;
  return {
    ok: result.ok,
    profileId: result.ok ? legacyId : null,
    dnsFlushed: dnsStep?.status === 'applied',
    error: result.error,
  };
});

ipcMain.handle('corepulse:scan-large-files', async (_event, minSizeMB = 50) => {
  const thresholdBytes = Math.max(10, Number(minSizeMB) || 50) * 1024 * 1024;
  const home = os.homedir();
  const scanRoots = [
    { dir: path.join(home, 'Downloads'), label: 'Downloads' },
    { dir: path.join(home, 'Desktop'), label: 'Desktop' },
    { dir: path.join(home, 'Documents'), label: 'Documents' },
    { dir: path.join(home, 'Videos'), label: 'Videos' },
  ].filter((r) => fs.existsSync(r.dir));

  const largeFiles = [];
  const maxFilesScanned = 12000;
  let scannedCount = 0;

  for (const root of scanRoots) {
    if (!verifySafeDirectoryRoot(root.dir).ok) continue;
    const stack = [{ dir: root.dir, depth: 0 }];
    while (stack.length > 0 && scannedCount < maxFilesScanned) {
      const current = stack.pop();
      if (current.depth > 5) continue;
      let entries;
      try {
        entries = fs.readdirSync(current.dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (scannedCount >= maxFilesScanned) break;
        const fullPath = path.join(current.dir, entry.name);
        try {
          if (entry.isSymbolicLink()) continue;
          if (entry.isDirectory()) {
            const lower = entry.name.toLowerCase();
            if (lower === 'node_modules' || lower === '.git' || lower.startsWith('$')) continue;
            const dirCheck = verifyRealPathInsideRoot(fullPath, root.dir, { expectDirectory: true });
            if (dirCheck.ok) stack.push({ dir: fullPath, depth: current.depth + 1 });
          } else if (entry.isFile()) {
            scannedCount += 1;
            const fileCheck = verifyRealPathInsideRoot(fullPath, root.dir);
            if (!fileCheck.ok) continue;
            const stat = fs.lstatSync(fullPath);
            if (stat.size >= thresholdBytes) {
              const ext = path.extname(entry.name).toLowerCase().replace('.', '') || 'file';
              largeFiles.push({
                id: `lf-${Buffer.from(fullPath).toString('base64').slice(0, 24)}`,
                name: entry.name,
                path: fullPath,
                folder: root.label,
                extension: ext,
                sizeMB: Number((stat.size / (1024 * 1024)).toFixed(1)),
                modifiedAt: stat.mtime.toISOString(),
              });
            }
          }
        } catch {
          // Skip inaccessible file
        }
      }
    }
  }

  largeFiles.sort((a, b) => b.sizeMB - a.sizeMB);
  return {
    scannedCount,
    files: largeFiles.slice(0, 40),
  };
});

ipcMain.handle('corepulse:trash-file', async (_event, filePath) => {
  if (typeof filePath !== 'string' || !filePath) {
    return { ok: false, error: 'Invalid file path.' };
  }
  const home = os.homedir();
  const allowedRoots = [
    path.join(home, 'Downloads'),
    path.join(home, 'Desktop'),
    path.join(home, 'Documents'),
    path.join(home, 'Videos'),
  ];
  const isAllowed = allowedRoots.some((root) => verifyRealPathInsideRoot(filePath, root).ok);
  if (!isAllowed) {
    return { ok: false, error: 'Only real files inside Downloads, Desktop, Documents, or Videos can be trashed.' };
  }

  try {
    const lstat = fs.lstatSync(filePath);
    if (lstat.isSymbolicLink() || !lstat.isFile()) {
      return { ok: false, error: 'Refused to trash a symlink or directory.' };
    }
    const sizeMB = Number((lstat.size / (1024 * 1024)).toFixed(1));
    await shell.trashItem(filePath);
    return { ok: true, freedMB: sizeMB };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to move file to Recycle Bin.' };
  }
});

ipcMain.handle('corepulse:show-in-folder', async (_event, filePath) => {
  if (typeof filePath !== 'string' || !filePath || !fs.existsSync(filePath)) {
    return { ok: false };
  }
  shell.showItemInFolder(filePath);
  return { ok: true };
});

// ============================================================================
// App Lifecycle (Headless --scheduled-scan + Instant Window Startup + System Tray)
// ============================================================================

const isScheduledScanRun = process.argv.includes('--scheduled-scan');

// Single-instance lock applies ONLY to GUI launches so headless Task Scheduler runs
// never conflict with a tray-minimized CorePulse window.
if (!isScheduledScanRun) {
  const hasLock = app.requestSingleInstanceLock();
  if (!hasLock) {
    isQuitting = true;
    app.quit();
  } else {
    app.on('second-instance', () => {
      showMainWindow();
    });
  }
}

app.on('before-quit', () => {
  isQuitting = true;
  destroyTray();
});

app.whenReady().then(async () => {
  if (isScheduledScanRun) {
    if (IS_WIN) {
      isRunningAsAdmin = await checkIsWindowsAdmin();
    }
    await runScheduledScanHeadless();
    app.quit();
    return;
  }

  // Standalone EXE builds elevate at launch via requireAdministrator manifest.
  // asInvoker launches (Microsoft Store MSIX & dev) open the window immediately and
  // show the in-app Standard User banner with on-demand "Restart as Administrator".
  createWindow();
  ensureSystemTray();

  if (IS_WIN) {
    checkIsWindowsAdmin()
      .then((admin) => {
        isRunningAsAdmin = admin;
      })
      .catch(() => {
        isRunningAsAdmin = false;
      });
    inspectProfileSystemState()
      .then(() => rebuildTrayMenu())
      .catch(() => null);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else {
      showMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  const state = loadProfileTrayState();
  if (shouldHideWindowOnClose(state.minimizeToTrayOnClose, isQuitting) && appTray && !appTray.isDestroyed()) {
    return;
  }
  if (process.platform !== 'darwin') app.quit();
});
