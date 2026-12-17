'use strict';

const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  UNSCANNED_MODULE_IDS,
  normalizeProcessName,
  isProtectedProcess,
  resolveRunCommandExecutable,
  computeSystemCpuPercent,
  computeProcessCpuPercent,
  evaluateRepairOutcome,
  buildTaskSchedulerXml,
  parseTaskSchedulerXml,
  buildStartupApprovedBytes,
  isStartupApprovedEnabled,
  isAllowedNavigationUrl,
  isPathInsideRoot,
} = require('./coreRules.cjs');

const IS_WIN = process.platform === 'win32';
const TASK_NAME = 'CorePulseSmartPerformanceScan';
const MAX_SCAN_ENTRIES_PER_ROOT = 8000;
const POWER_GUIDS = {
  balanced: '381b4222-f694-41f0-9685-ff5bb260df2e',
  'high-performance': '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
  'power-saver': 'a1841308-3541-4fab-bc81-f71556f20b4a',
};

// Fix 10: Operation lock, monotonic scan IDs, cancellation set, and immutable per-scan snapshots
let activeOperation = 'idle'; // 'idle' | 'scanning' | 'repairing'
let nextScanSeq = 1;
let activeScanId = null;
const cancelledScanIds = new Set();
const scanSnapshots = new Map(); // scanId -> immutable snapshot
let latestScanId = null;

// Fix 2: Telemetry monotonic sample sequence & per-PID CPU tracking
let telemetrySampleSeq = 0;
let lastProcessCpuSample = {
  timestampMs: 0,
  byPid: new Map(), // pid -> { cpuSec, name }
};

// Latest Disk Analyzer enumerated paths (Fix 6: delete only disclosed files)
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
 * Fix 6: Measure directory and record exact disclosed file paths (up to maxEntries).
 * Tracks capHit so UI can explicitly disclose when the file cap was reached.
 */
function measureDirectoryWithFiles(dirPath, maxEntries = MAX_SCAN_ENTRIES_PER_ROOT) {
  let bytes = 0;
  let files = 0;
  let capHit = false;
  const filePaths = [];

  if (!dirPath || !fs.existsSync(dirPath)) {
    return { bytes: 0, files: 0, capHit: false, filePaths: [] };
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
          stack.push(fullPath);
        } else if (entry.isFile()) {
          const stat = fs.statSync(fullPath);
          bytes += stat.size;
          files += 1;
          filePaths.push(fullPath);
        }
      } catch {
        // Skip locked/inaccessible files
      }
    }
  }

  return { bytes, files, capHit, filePaths };
}

function measureDirectoriesWithFiles(dirs, maxEntriesPerRoot = MAX_SCAN_ENTRIES_PER_ROOT) {
  let bytes = 0;
  let files = 0;
  let capHit = false;
  const filePaths = [];

  for (const dir of dirs) {
    const m = measureDirectoryWithFiles(dir, maxEntriesPerRoot);
    bytes += m.bytes;
    files += m.files;
    if (m.capHit) capHit = true;
    for (const fp of m.filePaths) {
      filePaths.push(fp);
    }
  }

  return { bytes, files, capHit, filePaths };
}

/**
 * Fix 6: Delete ONLY the exact enumerated file paths from the scan snapshot,
 * verifying each file still resides strictly inside one of the allowed root directories
 * and is not a symlink.
 */
function deleteEnumeratedFiles(filePaths, allowedRoots) {
  let freedBytes = 0;
  let removedFiles = 0;
  let skippedFiles = 0;
  const roots = Array.isArray(allowedRoots) ? allowedRoots.filter(Boolean) : [];
  const candidateDirs = new Set();

  for (const filePath of filePaths) {
    if (typeof filePath !== 'string' || !filePath) continue;
    const insideAllowed = roots.some((root) => isPathInsideRoot(filePath, root));
    if (!insideAllowed) {
      skippedFiles += 1;
      continue;
    }
    try {
      const lstat = fs.lstatSync(filePath);
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        skippedFiles += 1;
        continue;
      }
      const size = lstat.size;
      fs.unlinkSync(filePath);
      freedBytes += size;
      removedFiles += 1;
      candidateDirs.add(path.dirname(filePath));
    } catch {
      skippedFiles += 1;
    }
  }

  // Attempt best-effort removal of now-empty subdirectories strictly inside allowed roots
  const sortedDirs = [...candidateDirs].sort((a, b) => b.length - a.length);
  for (const dir of sortedDirs) {
    if (roots.some((root) => isPathInsideRoot(dir, root))) {
      try {
        fs.rmdirSync(dir);
      } catch {
        // Ignore non-empty or locked dirs
      }
    }
  }

  return { freedBytes, removedFiles, skippedFiles };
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

/**
 * Read current Windows Task Scheduler task state via `schtasks /Query /XML`.
 */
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
 * Perform a full real Windows diagnostic scan and store an immutable snapshot for scanId.
 * Shared by interactive IPC scan AND `--scheduled-scan` CLI execution.
 */
async function performSystemScan(scanId) {
  const hostname = os.hostname();
  const findingsByModule = {
    'accumulated-junk': [],
    'usability-issues': [],
    'windows-settings': [],
    'system-errors': [],
    'registry-errors': [],
    'dns-routing': [],
    'browser-bottlenecks': [],
    'network-adapter': [],
    'background-bandwidth': [],
    'startup-threats': [],
    'browser-hijackers': [],
    'defender-firewall': [],
    'security-policies': [],
  };

  // Fix 4 & 7: Explicit per-module check statuses ('scanned' | 'not-scanned' | 'unavailable')
  const moduleStatuses = {
    'accumulated-junk': 'scanned',
    'usability-issues': IS_WIN ? 'scanned' : 'unavailable',
    'windows-settings': IS_WIN ? 'scanned' : 'unavailable',
    'system-errors': IS_WIN ? 'scanned' : 'unavailable',
    'registry-errors': IS_WIN ? 'scanned' : 'unavailable',
    'dns-routing': 'not-scanned', // Fix 13: No bogus DNS cache auto-flagging
    'browser-bottlenecks': 'scanned',
    'network-adapter': 'not-scanned',
    'background-bandwidth': 'not-scanned',
    'startup-threats': 'not-scanned',
    'browser-hijackers': 'not-scanned',
    'defender-firewall': IS_WIN ? 'scanned' : 'unavailable',
    'security-policies': 'not-scanned',
  };

  const moduleNotes = {};

  // Snapshot structures (Fix 6 & 10)
  const snapshot = {
    scanId,
    createdAt: Date.now(),
    userTempRoot: os.tmpdir(),
    userTempFiles: [],
    crashRoots: [],
    crashFiles: [],
    browserRoots: [],
    browserFiles: [],
    recycleBinBytes: 0,
    recycleBinCount: 0,
    brokenShortcuts: [], // [{ shortcutPath, targetPath, rootDir }]
    invalidRunKeys: [], // [{ name, rawValue, resolvedPath }]
  };

  // 1. User Temp Directory (%TEMP%)
  const userTempDir = os.tmpdir();
  const userTemp = measureDirectoryWithFiles(userTempDir, MAX_SCAN_ENTRIES_PER_ROOT);
  if (isScanCancelled(scanId)) return null;

  snapshot.userTempFiles = userTemp.filePaths;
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
  snapshot.crashFiles = crashMeasure.filePaths;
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
  snapshot.browserFiles = browserMeasure.filePaths;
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

  // Fix 4: Only real counted files — NO synthetic "+ 450"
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

      # 2. Broken Desktop & Start Menu shortcuts (Fix 5: skip reparse points/symlinks & offline/UNC targets)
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

      # 3. Raw HKCU Run registry entries (Fix 1: parsed in Node with resolveRunCommandExecutable)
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

      # 4. Defender (Fix 7: -ErrorAction Stop inside explicit try/catch; never fabricate healthy)
      try {
        $mp = Get-MpComputerStatus -ErrorAction Stop
        $result.defenderQueried = $true
        $result.defenderEnabled = [bool]$mp.RealTimeProtectionEnabled
        $result.signatureAgeDays = [int]$mp.AntivirusSignatureAge
      } catch {
        $result.defenderQueried = $false
        $result.defenderError = $_.Exception.Message
      }

      # 5. Firewall (Fix 7: -ErrorAction Stop inside explicit try/catch)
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
            detail: `${audit.recycleCount} deleted item${audit.recycleCount === 1 ? '' : 's'} occupying disk space.`,
            sizeMB: recMB,
            impactLabel: recMB > 0 ? `${formatMBLabel(recMB)} reclaimable` : `${audit.recycleCount} items`,
            severity: recMB >= 500 ? 'high' : 'low',
            selected: true,
            resolved: false,
          });
        }

        // Broken Shortcuts (Fix 5)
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

        // Invalid HKCU Run Registry Entries (Fix 1: resolved in Node via resolveRunCommandExecutable)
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

        // Windows Settings: Pending Reboot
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

        // System Errors (Event Viewer last 24h)
        if (!audit.eventsQueried) {
          moduleStatuses['system-errors'] = 'unavailable';
          moduleNotes['system-errors'] = 'System Event Log could not be read under current permissions.';
        } else if (Number(audit.sysErrorCount || 0) >= 5) {
          findingsByModule['system-errors'].push({
            id: 'win-event-errors',
            label: 'Recent Windows System Event Errors',
            location: 'Event Viewer · System Log (Last 24h)',
            detail: `${audit.sysErrorCount} critical/error system events logged in the past 24 hours. Review in Event Viewer if you notice crashes.`,
            impactLabel: `${audit.sysErrorCount} logged events`,
            severity: audit.sysErrorCount >= 15 ? 'high' : 'medium',
            selected: false,
            resolved: false,
          });
        }

        // Fix 7: Defender & Firewall Guard — explicit unavailable state if either query failed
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

  // Ensure unscanned module IDs are always explicitly marked not-scanned
  for (const unscannedId of UNSCANNED_MODULE_IDS) {
    moduleStatuses[unscannedId] = 'not-scanned';
  }

  // Fix 10: Do NOT store snapshot or return results if cancelled during scan
  if (isScanCancelled(scanId)) {
    return null;
  }

  // Freeze snapshot and retain only recent snapshots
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
 * Fix 3: Handle headless `--scheduled-scan` CLI launch from Windows Task Scheduler.
 */
async function runScheduledScanHeadless() {
  const startedAt = new Date().toISOString();
  try {
    const taskState = await queryTaskSchedulerState();
    const pluggedInOnly = taskState.schedule ? Boolean(taskState.schedule.pluggedInOnly) : true;

    if (IS_WIN && pluggedInOnly) {
      const powerRes = await runPowerShell(
        `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus`,
        8000
      );
      if (powerRes.ok && powerRes.stdout && powerRes.stdout.toLowerCase() === 'offline') {
        appendScheduledHistory({
          timestamp: startedAt,
          status: 'skipped-on-battery',
          issuesFound: 0,
          filesInspected: 0,
          note: 'Skipped scheduled scan because PC was running on battery power.',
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
        ? `Scheduled scan inspected ${result.filesInspected.toLocaleString()} items and found ${totalIssues} issue${totalIssues === 1 ? '' : 's'}.`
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

function createWindow() {
  const icoPath = path.join(__dirname, '..', 'build', 'icon.ico');
  const fallbackIcon = path.join(
    __dirname,
    '..',
    'src',
    'assets',
    'images',
    'corepulse_app_icon_1797490224351.jpg'
  );
  const windowIcon = fs.existsSync(icoPath)
    ? icoPath
    : fs.existsSync(fallbackIcon)
      ? fallbackIcon
      : undefined;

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

  // Fix 14: Deny all popup windows and block untrusted navigation/redirects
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

  if (devServerUrl) {
    win.loadURL(devServerUrl);
  } else {
    win.loadFile(indexHtmlPath);
  }
}

// ============================================================================
// IPC: Diagnostic Scan & Cancellation (Fixes 1, 4, 5, 6, 7, 10, 13)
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
// IPC: Per-Finding Repair Engine (Fixes 1, 5, 6, 10, 13)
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
      reclaimedMB: 0,
      removedFiles: 0,
      lockedFiles: 0,
      removedRunKeys: [],
    };
  }

  activeOperation = 'repairing';

  const fixedIds = [];
  const skippedIds = [];
  const removedRunKeys = [];
  let totalReclaimedBytes = 0;
  let totalRemovedFiles = 0;
  let totalLockedFiles = 0;

  try {
    for (const id of findingIds) {
      if (id === 'win-user-temp') {
        const res = deleteEnumeratedFiles(snapshot.userTempFiles, [snapshot.userTempRoot]);
        totalReclaimedBytes += res.freedBytes;
        totalRemovedFiles += res.removedFiles;
        totalLockedFiles += res.skippedFiles;
        const outcome = evaluateRepairOutcome('file-cleanup', { removedFiles: res.removedFiles });
        if (outcome.fixed) fixedIds.push(id);
        else skippedIds.push(id);
      } else if (id === 'win-crash-dumps') {
        const res = deleteEnumeratedFiles(snapshot.crashFiles, snapshot.crashRoots);
        totalReclaimedBytes += res.freedBytes;
        totalRemovedFiles += res.removedFiles;
        totalLockedFiles += res.skippedFiles;
        const outcome = evaluateRepairOutcome('file-cleanup', { removedFiles: res.removedFiles });
        if (outcome.fixed) fixedIds.push(id);
        else skippedIds.push(id);
      } else if (id === 'win-browser-cache') {
        const res = deleteEnumeratedFiles(snapshot.browserFiles, snapshot.browserRoots);
        totalReclaimedBytes += res.freedBytes;
        totalRemovedFiles += res.removedFiles;
        totalLockedFiles += res.skippedFiles;
        const outcome = evaluateRepairOutcome('file-cleanup', { removedFiles: res.removedFiles });
        if (outcome.fixed) fixedIds.push(id);
        else skippedIds.push(id);
      } else if (id === 'win-recycle-bin' && IS_WIN) {
        // Fix 6: Verify actual empty (do NOT silently swallow errors) and count bytes only on verified empty
        const res = await runPowerShell(`
          try {
            Clear-RecycleBin -Force -ErrorAction Stop
            $shell = New-Object -ComObject Shell.Application
            $remaining = @($shell.NameSpace(10).Items()).Count
            @{ emptied = ($remaining -eq 0); remaining = $remaining } | ConvertTo-Json -Compress
          } catch {
            @{ emptied = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
          }
        `);
        let emptied = false;
        if (res.ok && res.stdout) {
          try {
            const parsed = JSON.parse(res.stdout);
            emptied = Boolean(parsed.emptied);
          } catch {
            emptied = false;
          }
        }
        const outcome = evaluateRepairOutcome('recycle-bin', { emptySucceeded: emptied });
        if (outcome.fixed) {
          totalReclaimedBytes += Number(snapshot.recycleBinBytes || 0);
          totalRemovedFiles += Math.max(1, Number(snapshot.recycleBinCount || 0));
          fixedIds.push(id);
        } else {
          skippedIds.push(id);
        }
      } else if (id === 'win-broken-shortcuts') {
        // Fix 5: Re-verify each shortcut before deleting (still inside Desktop/StartMenu, not symlink, target still missing)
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
            !isPathInsideRoot(shortcutPath, rootDir)
          ) {
            continue;
          }

          eligibleChecked += 1;

          try {
            const lstat = fs.lstatSync(shortcutPath);
            if (lstat.isSymbolicLink() || !lstat.isFile()) {
              failedDeletes += 1;
              continue;
            }
          } catch {
            // Shortcut was already deleted externally
            noLongerBrokenCount += 1;
            continue;
          }

          // If target came back online/exists now, do NOT delete the shortcut
          if (targetPath && fs.existsSync(targetPath)) {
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
        // Fix 1: Re-read & re-resolve immediately before Remove-ItemProperty, then verify absence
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

          // Re-verify value matches snapshot and executable is STILL orphaned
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
        // Informational / manual-only system items (e.g., pending reboot, firewall/defender off)
        skippedIds.push(id);
      }
    }

    return {
      ok: true,
      fixedIds,
      skippedIds,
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
// IPC: Startup Apps via Windows Native StartupApproved\Run (Fix 9)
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

    # Fix 9: Safe migration from legacy HKCU\\Software\\CorePulse\\DisabledRun back into Run + StartupApproved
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
            # Confirm present in Run before touching StartupApproved or deleting legacy key
            $confirmed = Get-ItemPropertyValue -Path $runPath -Name $lp.Name -ErrorAction Stop
            if ($confirmed) {
              New-ItemProperty -Path $approvedPath -Name $lp.Name -PropertyType Binary -Value $disabledBytes -Force -ErrorAction Stop | Out-Null
              Remove-ItemProperty -Path $legacyPath -Name $lp.Name -ErrorAction SilentlyContinue
            }
          } catch {}
        }
      }
    } catch {}

    # Read Run entries & join StartupApproved\Run binary bytes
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
        // Fix 9: Do NOT fabricate impact/delaySeconds on Windows desktop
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

  // Fix 9: Write ONLY StartupApproved\Run REG_BINARY — NEVER delete from HKCU\...\Run
  const psScript = `
    $runPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
    $approvedPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
    $name = $env:CP_KEY_NAME
    $hex = $env:CP_BYTES_HEX
    try {
      # Verify the entry actually exists in Run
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

// Safe Undo: Restore an orphaned HKCU Run key removed during repair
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
// IPC: Real Drive C:\ Breakdown & Disclosed-File Cleanup (Fix 6)
// ============================================================================

ipcMain.handle('corepulse:get-disk-info', async () => {
  if (!IS_WIN) return null;

  const userTempRoot = os.tmpdir();
  const crashRoots = getCrashDumpDirs();
  const browserRoots = getBrowserCacheDirs();

  const userTemp = measureDirectoryWithFiles(userTempRoot, MAX_SCAN_ENTRIES_PER_ROOT);
  const crashMeasure = measureDirectoriesWithFiles(crashRoots, MAX_SCAN_ENTRIES_PER_ROOT);
  const browserMeasure = measureDirectoriesWithFiles(browserRoots, MAX_SCAN_ENTRIES_PER_ROOT);

  // Store exact disclosed file lists for subsequent clean-disk-target calls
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
  let skippedFiles = 0;
  let recycleEmptied = false;
  let recycleRequested = false;

  try {
    if (targetId === 'f-temp-win' || targetId === 'all') {
      const snap = diskSnapshotByTarget['f-temp-win'];
      const r = deleteEnumeratedFiles(snap.files, snap.roots);
      freedBytes += r.freedBytes;
      removedFiles += r.removedFiles;
      skippedFiles += r.skippedFiles;
      snap.files = [];
    }

    if (targetId === 'f-temp-shader' || targetId === 'all') {
      const snap = diskSnapshotByTarget['f-temp-shader'];
      const r = deleteEnumeratedFiles(snap.files, snap.roots);
      freedBytes += r.freedBytes;
      removedFiles += r.removedFiles;
      skippedFiles += r.skippedFiles;
      snap.files = [];
    }

    if ((targetId === 'f-temp-recycle' || targetId === 'all') && IS_WIN) {
      recycleRequested = true;
      const recSnap = diskSnapshotByTarget['f-temp-recycle'];
      const res = await runPowerShell(`
        try {
          Clear-RecycleBin -Force -ErrorAction Stop
          $shell = New-Object -ComObject Shell.Application
          $remaining = @($shell.NameSpace(10).Items()).Count
          @{ emptied = ($remaining -eq 0) } | ConvertTo-Json -Compress
        } catch {
          @{ emptied = $false } | ConvertTo-Json -Compress
        }
      `);
      try {
        recycleEmptied = Boolean(JSON.parse(res.stdout || '{}').emptied);
      } catch {
        recycleEmptied = false;
      }
      if (recycleEmptied) {
        freedBytes += Number(recSnap.bytes || 0);
        removedFiles += Math.max(1, Number(recSnap.count || 0));
        recSnap.bytes = 0;
        recSnap.count = 0;
      }
    }

    // Fix 6: Return ok: false if nothing was removed / Recycle Bin failed
    const succeeded =
      targetId === 'f-temp-recycle'
        ? recycleEmptied
        : removedFiles > 0 || (recycleRequested && recycleEmptied);

    return {
      ok: succeeded,
      error: succeeded
        ? null
        : targetId === 'f-temp-recycle'
          ? 'Could not empty Windows Recycle Bin.'
          : 'No enumerated files could be deleted (files may be locked by running apps or already cleaned).',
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
// IPC: Live Telemetry & Protected Process Management (Fix 2)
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
    // Give a brief interval on non-Windows so cpuSnapA -> cpuSnapB measures a real delta
    await sleep(120);
  }

  // Fix 2: Compute CPU % from this sample's own snapA -> snapB pair (never racy global snapshot)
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

// Fix 2: Re-resolve live image name by PID before kill, enforce denylist, NEVER pass /T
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

  // Resolve LIVE image name for PID right before calling taskkill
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

  // Fix 2: Terminate ONLY the single PID — NO /T flag!
  const res = await runCommand('taskkill.exe', ['/PID', String(pid), '/F'], 10000);
  return {
    ok: res.ok,
    error: res.ok ? null : res.stderr || res.error || 'Failed to terminate process.',
  };
});

// ============================================================================
// IPC: Windows Task Scheduler (Fix 3)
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

  // Create/update via Task Scheduler XML so <DisallowStartIfOnBatteries> is enforced natively
  const xml = buildTaskSchedulerXml(schedule, process.execPath);
  const tempXmlPath = path.join(os.tmpdir(), `corepulse-task-${process.pid}-${Date.now()}.xml`);
  try {
    // Write UTF-16LE with BOM as expected by Windows Task Scheduler XML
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
// IPC: Differentiators (Battery Health, Power Profiles, Large File Hunter)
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

ipcMain.handle('corepulse:get-power-profile', async () => {
  if (!IS_WIN) return { activeGuid: null, profileId: 'balanced', label: 'Balanced' };

  const res = await runCommand('powercfg.exe', ['/getactivescheme'], 8000);
  if (!res.ok || !res.stdout) {
    return { activeGuid: null, profileId: 'balanced', label: 'Balanced' };
  }
  const match = /([0-9a-fA-F-]{36})\s+\(([^)]+)\)/.exec(res.stdout);
  const guid = match ? match[1].toLowerCase() : null;
  const label = match ? match[2] : 'Balanced';

  let profileId = 'balanced';
  if (guid === POWER_GUIDS['high-performance'] || /high|ultimate|performance/i.test(label)) {
    profileId = 'gaming-boost';
  } else if (guid === POWER_GUIDS['power-saver'] || /saver|eco/i.test(label)) {
    profileId = 'silent-battery';
  }

  return { activeGuid: guid, profileId, label };
});

ipcMain.handle('corepulse:apply-power-profile', async (_event, profileId) => {
  if (!IS_WIN) return { ok: false, error: 'Power profiles are only available on Windows desktop.' };

  let targetGuid = POWER_GUIDS.balanced;
  if (profileId === 'gaming-boost') targetGuid = POWER_GUIDS['high-performance'];
  if (profileId === 'silent-battery') targetGuid = POWER_GUIDS['power-saver'];

  let res = await runCommand('powercfg.exe', ['/setactive', targetGuid], 8000);
  let fallbackUsed = false;

  if (!res.ok && targetGuid !== POWER_GUIDS.balanced) {
    const dupRes = await runCommand('powercfg.exe', ['/duplicatescheme', targetGuid], 8000);
    const createdGuid = /([0-9a-fA-F-]{36})/.exec(dupRes.stdout || '')?.[1];
    if (createdGuid) {
      res = await runCommand('powercfg.exe', ['/setactive', createdGuid], 8000);
    } else {
      res = await runCommand('powercfg.exe', ['/setactive', POWER_GUIDS.balanced], 8000);
      fallbackUsed = true;
    }
  }

  let dnsFlushed = false;
  if (profileId === 'gaming-boost') {
    const dnsRes = await runCommand('ipconfig.exe', ['/flushdns'], 8000);
    dnsFlushed = dnsRes.ok;
  }

  return {
    ok: res.ok,
    profileId,
    fallbackUsed,
    dnsFlushed,
    error: res.ok ? null : res.stderr || res.error || 'Could not switch Windows power scheme.',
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
            stack.push({ dir: fullPath, depth: current.depth + 1 });
          } else if (entry.isFile()) {
            scannedCount += 1;
            const stat = fs.statSync(fullPath);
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
  const isAllowed = allowedRoots.some((root) => isPathInsideRoot(filePath, root));
  if (!isAllowed) {
    return { ok: false, error: 'Only files inside user Downloads, Desktop, Documents, or Videos can be trashed.' };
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
// App Lifecycle (with --scheduled-scan headless support)
// ============================================================================

const isScheduledScanRun = process.argv.includes('--scheduled-scan');

app.whenReady().then(async () => {
  if (isScheduledScanRun) {
    await runScheduledScanHeadless();
    app.quit();
    return;
  }

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
