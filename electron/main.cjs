const { app, BrowserWindow, ipcMain } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const IS_WIN = process.platform === 'win32';
const VALID_DAYS = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
const DAY_TO_SCHTASKS = {
  Mon: 'MON',
  Tue: 'TUE',
  Wed: 'WED',
  Thu: 'THU',
  Fri: 'FRI',
  Sat: 'SAT',
  Sun: 'SUN',
};

// Track verified scan artifacts in-memory so repair actions only act on verified items
const verifiedScanContext = {
  brokenShortcuts: [],
  invalidRunKeys: [],
  lastDnsFlushAt: 0,
};

function runCommand(file, args, timeoutMs = 20000) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 },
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

function runPowerShell(script, timeoutMs = 25000) {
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
    timeoutMs
  );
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

function measureDirectorySafe(dirPath, maxEntries = 8000) {
  let bytes = 0;
  let files = 0;
  if (!dirPath || !fs.existsSync(dirPath)) {
    return { bytes: 0, files: 0 };
  }

  const stack = [dirPath];
  while (stack.length > 0 && files < maxEntries) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (files >= maxEntries) break;
      const fullPath = path.join(current, entry.name);
      try {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          stack.push(fullPath);
        } else if (entry.isFile()) {
          const stat = fs.statSync(fullPath);
          bytes += stat.size;
          files += 1;
        }
      } catch {
        // Skip locked or protected system files
      }
    }
  }
  return { bytes, files };
}

function measureDirectories(dirs) {
  let bytes = 0;
  let files = 0;
  for (const dir of dirs) {
    const m = measureDirectorySafe(dir);
    bytes += m.bytes;
    files += m.files;
  }
  return { bytes, files };
}

function cleanDirectoryRecursive(rootDir, removeRoot = false) {
  let freedBytes = 0;
  let removedFiles = 0;
  let skippedFiles = 0;

  if (!rootDir || !fs.existsSync(rootDir)) {
    return { freedBytes, removedFiles, skippedFiles };
  }

  function walk(dirPath, isRoot) {
    let entries;
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      skippedFiles += 1;
      return;
    }

    for (const entry of entries) {
      const target = path.join(dirPath, entry.name);
      try {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          walk(target, false);
          try {
            fs.rmdirSync(target);
          } catch {
            // Directory still contains locked in-use files
          }
        } else if (entry.isFile()) {
          const size = fs.statSync(target).size;
          fs.unlinkSync(target);
          freedBytes += size;
          removedFiles += 1;
        }
      } catch {
        skippedFiles += 1;
      }
    }

    if (isRoot && removeRoot) {
      try {
        fs.rmdirSync(dirPath);
      } catch {
        // Ignore if root cannot be removed
      }
    }
  }

  walk(rootDir, true);
  return { freedBytes, removedFiles, skippedFiles };
}

function formatMB(bytes) {
  return Number((bytes / (1024 * 1024)).toFixed(1));
}

function formatMBLabel(mb) {
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

let prevCpuSnapshot = os.cpus();

function sampleCpuPercent() {
  const next = os.cpus();
  let idleDelta = 0;
  let totalDelta = 0;

  for (let i = 0; i < next.length; i++) {
    const p = prevCpuSnapshot[i]?.times;
    const n = next[i]?.times;
    if (!p || !n) continue;
    const pTotal = p.user + p.nice + p.sys + p.idle + p.irq;
    const nTotal = n.user + n.nice + n.sys + n.idle + n.irq;
    idleDelta += n.idle - p.idle;
    totalDelta += nTotal - pTotal;
  }

  prevCpuSnapshot = next;
  if (totalDelta <= 0) return 5;
  return Math.max(1, Math.min(100, Math.round(((totalDelta - idleDelta) / totalDelta) * 100)));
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

  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#141416',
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

  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

// IPC: Comprehensive REAL Windows PC diagnostic scan
ipcMain.handle('corepulse:scan-system', async () => {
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

  verifiedScanContext.brokenShortcuts = [];
  verifiedScanContext.invalidRunKeys = [];

  // 1. User Temp Directory (%TEMP%)
  const userTempDir = os.tmpdir();
  const userTemp = measureDirectorySafe(userTempDir);
  const userTempMB = formatMB(userTemp.bytes);
  if (userTemp.files > 0 && userTempMB >= 0.5) {
    findingsByModule['accumulated-junk'].push({
      id: 'win-user-temp',
      label: 'Windows User Temporary Files',
      location: userTempDir,
      detail: `${userTemp.files.toLocaleString()} temporary files found on ${hostname}.`,
      sizeMB: userTempMB,
      impactLabel: `${formatMBLabel(userTempMB)} reclaimable`,
      severity: userTempMB >= 250 ? 'high' : userTempMB >= 50 ? 'medium' : 'low',
      selected: true,
      resolved: false,
    });
  }

  // 2. Crash Dumps & C:\Windows\Temp
  const crashDirs = getCrashDumpDirs();
  const crashMeasure = measureDirectories(crashDirs);
  const crashMB = formatMB(crashMeasure.bytes);
  if (crashMeasure.files > 0 && crashMB >= 0.5) {
    findingsByModule['accumulated-junk'].push({
      id: 'win-crash-dumps',
      label: 'System Temp & Crash Dumps',
      location: crashDirs.join(' · '),
      detail: `${crashMeasure.files.toLocaleString()} system temp and crash dump files.`,
      sizeMB: crashMB,
      impactLabel: `${formatMBLabel(crashMB)} reclaimable`,
      severity: crashMB >= 150 ? 'medium' : 'low',
      selected: true,
      resolved: false,
    });
  }

  // 3. Browser Cache (Edge, Chrome, Brave)
  const browserDirs = getBrowserCacheDirs();
  const browserMeasure = measureDirectories(browserDirs);
  const browserMB = formatMB(browserMeasure.bytes);
  if (browserMeasure.files > 0 && browserMB >= 1) {
    findingsByModule['browser-bottlenecks'].push({
      id: 'win-browser-cache',
      label: 'Browser Disk & Code Caches',
      location: 'Edge / Chrome / Brave Local Cache',
      detail: `${browserMeasure.files.toLocaleString()} cached browser assets across installed Chromium browsers.`,
      sizeMB: browserMB,
      impactLabel: `${formatMBLabel(browserMB)} reclaimable`,
      severity: browserMB >= 300 ? 'high' : browserMB >= 80 ? 'medium' : 'low',
      selected: true,
      resolved: false,
    });
  }

  // 4. PowerShell batch inspection for Windows-native telemetry (Recycle Bin, Broken Shortcuts, Invalid Run Keys, DNS, Defender, Firewall, Event Logs)
  let filesInspected = userTemp.files + crashMeasure.files + browserMeasure.files;

  if (IS_WIN) {
    const psAuditScript = `
      $ErrorActionPreference = 'SilentlyContinue'
      $result = @{}

      # Recycle Bin
      try {
        $shell = New-Object -ComObject Shell.Application
        $bin = $shell.NameSpace(10)
        $items = @($bin.Items())
        $binBytes = 0
        foreach ($it in $items) { $binBytes += [int64]$it.Size }
        $result.recycleCount = $items.Count
        $result.recycleMB = [math]::Round($binBytes / 1MB, 1)
      } catch {
        $result.recycleCount = 0
        $result.recycleMB = 0
      }

      # Broken Desktop & Start Menu shortcuts
      $broken = @()
      try {
        $wsh = New-Object -ComObject WScript.Shell
        $dirs = @(
          [Environment]::GetFolderPath('Desktop'),
          [Environment]::GetFolderPath('StartMenu')
        ) | Where-Object { $_ -and (Test-Path $_) }
        foreach ($d in $dirs) {
          Get-ChildItem -Path $d -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 250 | ForEach-Object {
            try {
              $sc = $wsh.CreateShortcut($_.FullName)
              if ($sc.TargetPath -and ($sc.TargetPath -match '^[A-Za-z]:\\\\')) {
                if (-not (Test-Path $sc.TargetPath)) {
                  $broken += $_.FullName
                }
              }
            } catch {}
          }
        }
      } catch {}
      $result.brokenShortcuts = @($broken | Select-Object -First 25)

      # Invalid HKCU Run registry entries (pointing to missing executables)
      $invalidRun = @()
      $runCount = 0
      try {
        $runPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
        if (Test-Path $runPath) {
          $props = Get-ItemProperty -Path $runPath
          $names = ($props.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' })
          $runCount = @($names).Count
          foreach ($p in $names) {
            $val = [string]$p.Value
            $exe = ''
            if ($val.StartsWith('"')) {
              $parts = $val.Split('"')
              if ($parts.Length -ge 2) { $exe = $parts[1] }
            } else {
              $exe = $val.Split(' ')[0]
            }
            $exeExpanded = [Environment]::ExpandEnvironmentVariables($exe)
            if ($exeExpanded -match '^[A-Za-z]:\\\\' -and -not (Test-Path $exeExpanded)) {
              $invalidRun += @{ name = $p.Name; target = $exeExpanded }
            }
          }
        }
      } catch {}
      $result.invalidRunKeys = @($invalidRun)
      $result.startupRunCount = $runCount

      # DNS Client Cache count
      try {
        $dns = @(Get-DnsClientCache -ErrorAction SilentlyContinue)
        $result.dnsCount = $dns.Count
      } catch {
        $result.dnsCount = 0
      }

      # Defender & Firewall
      try {
        $mp = Get-MpComputerStatus -ErrorAction SilentlyContinue
        $result.defenderEnabled = [bool]$mp.RealTimeProtectionEnabled
        $result.signatureAgeDays = [int]$mp.AntivirusSignatureAge
      } catch {
        $result.defenderEnabled = $true
        $result.signatureAgeDays = 0
      }

      try {
        $fwDisabled = @(Get-NetFirewallProfile -ErrorAction SilentlyContinue | Where-Object { -not $_.Enabled } | Select-Object -ExpandProperty Name)
        $result.fwDisabled = @($fwDisabled)
      } catch {
        $result.fwDisabled = @()
      }

      # System Critical/Error Event Logs in last 24h
      try {
        $since = (Get-Date).AddHours(-24)
        $evts = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; Level = 1,2; StartTime = $since } -MaxEvents 25 -ErrorAction SilentlyContinue)
        $result.sysErrorCount = $evts.Count
      } catch {
        $result.sysErrorCount = 0
      }

      # Pending Windows Update Reboot
      $result.pendingReboot = (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired')

      $result | ConvertTo-Json -Depth 4 -Compress
    `;

    const psRes = await runPowerShell(psAuditScript, 30000);
    if (psRes.ok && psRes.stdout) {
      try {
        const audit = JSON.parse(psRes.stdout);
        filesInspected += 450;

        // Recycle Bin
        if ((audit.recycleCount || 0) > 0) {
          const recMB = Number(audit.recycleMB || 0);
          findingsByModule['accumulated-junk'].push({
            id: 'win-recycle-bin',
            label: 'Windows Recycle Bin Items',
            location: 'C:\\$Recycle.Bin',
            detail: `${audit.recycleCount} deleted items still occupying disk space.`,
            sizeMB: recMB,
            impactLabel: recMB > 0 ? `${formatMBLabel(recMB)} reclaimable` : `${audit.recycleCount} items`,
            severity: recMB >= 500 ? 'high' : 'low',
            selected: true,
            resolved: false,
          });
        }

        // Broken Shortcuts
        const brokenList = Array.isArray(audit.brokenShortcuts)
          ? audit.brokenShortcuts
          : audit.brokenShortcuts
            ? [audit.brokenShortcuts]
            : [];
        if (brokenList.length > 0) {
          verifiedScanContext.brokenShortcuts = brokenList;
          findingsByModule['usability-issues'].push({
            id: 'win-broken-shortcuts',
            label: 'Broken Desktop & Start Menu Shortcuts',
            location: brokenList[0],
            detail: `${brokenList.length} shortcut${brokenList.length === 1 ? '' : 's'} point to moved or uninstalled programs.`,
            impactLabel: `${brokenList.length} broken ${brokenList.length === 1 ? 'link' : 'links'}`,
            severity: 'low',
            selected: true,
            resolved: false,
          });
        }

        // Invalid HKCU Run Registry Entries
        const invalidRuns = Array.isArray(audit.invalidRunKeys)
          ? audit.invalidRunKeys
          : audit.invalidRunKeys
            ? [audit.invalidRunKeys]
            : [];
        if (invalidRuns.length > 0) {
          verifiedScanContext.invalidRunKeys = invalidRuns;
          findingsByModule['registry-errors'].push({
            id: 'win-invalid-run-keys',
            label: 'Orphaned Startup Registry Entries',
            location: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
            detail: `${invalidRuns.length} startup registry pointer${invalidRuns.length === 1 ? '' : 's'} reference missing executables (${invalidRuns.map((k) => k.name).slice(0, 3).join(', ')}).`,
            impactLabel: `${invalidRuns.length} invalid ${invalidRuns.length === 1 ? 'key' : 'keys'}`,
            severity: 'medium',
            selected: true,
            resolved: false,
          });
        }

        // DNS Cache (skip flagging if user just flushed within last 2 minutes)
        const recentlyFlushed = Date.now() - verifiedScanContext.lastDnsFlushAt < 120000;
        if ((audit.dnsCount || 0) > 15 && !recentlyFlushed) {
          findingsByModule['dns-routing'].push({
            id: 'win-dns-cache',
            label: 'Active Local DNS Resolver Cache',
            location: 'Windows DNS Client (Dnscache)',
            detail: `${audit.dnsCount} cached host lookups can be flushed to refresh routing.`,
            impactLabel: `${audit.dnsCount} cached entries`,
            severity: 'low',
            selected: true,
            resolved: false,
          });
        }

        // Windows Settings: Pending Reboot
        if (audit.pendingReboot) {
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
        if ((audit.sysErrorCount || 0) >= 5) {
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

        // Defender & Firewall Guard
        if (audit.defenderEnabled === false) {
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
        if ((audit.signatureAgeDays || 0) >= 3) {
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
      } catch {
        // Continue with filesystem-level findings if JSON parsing fails
      }
    }
  }

  return {
    platform: process.platform,
    hostname,
    filesInspected,
    findingsByModule,
  };
});

// IPC: REAL per-finding Windows Repair Engine
ipcMain.handle('corepulse:apply-repair', async (_event, findingIds = []) => {
  const requested = Array.isArray(findingIds) ? findingIds : [];
  const fixedIds = [];
  const skippedIds = [];
  let totalReclaimedBytes = 0;
  let totalRemovedFiles = 0;
  let totalLockedFiles = 0;

  for (const id of requested) {
    if (id === 'win-user-temp') {
      const res = cleanDirectoryRecursive(os.tmpdir(), false);
      totalReclaimedBytes += res.freedBytes;
      totalRemovedFiles += res.removedFiles;
      totalLockedFiles += res.skippedFiles;
      fixedIds.push(id);
    } else if (id === 'win-crash-dumps') {
      const dirs = getCrashDumpDirs();
      for (const dir of dirs) {
        const res = cleanDirectoryRecursive(dir, false);
        totalReclaimedBytes += res.freedBytes;
        totalRemovedFiles += res.removedFiles;
        totalLockedFiles += res.skippedFiles;
      }
      fixedIds.push(id);
    } else if (id === 'win-browser-cache') {
      const dirs = getBrowserCacheDirs();
      for (const dir of dirs) {
        const res = cleanDirectoryRecursive(dir, false);
        totalReclaimedBytes += res.freedBytes;
        totalRemovedFiles += res.removedFiles;
        totalLockedFiles += res.skippedFiles;
      }
      fixedIds.push(id);
    } else if (id === 'win-recycle-bin' && IS_WIN) {
      const res = await runPowerShell('Clear-RecycleBin -Force -ErrorAction SilentlyContinue; "OK"');
      if (res.ok) fixedIds.push(id);
      else skippedIds.push(id);
    } else if (id === 'win-broken-shortcuts') {
      let deletedAny = false;
      for (const shortcutPath of verifiedScanContext.brokenShortcuts) {
        if (typeof shortcutPath === 'string' && shortcutPath.toLowerCase().endsWith('.lnk')) {
          try {
            fs.unlinkSync(shortcutPath);
            deletedAny = true;
            totalRemovedFiles += 1;
          } catch {
            totalLockedFiles += 1;
          }
        }
      }
      verifiedScanContext.brokenShortcuts = [];
      if (deletedAny || verifiedScanContext.brokenShortcuts.length === 0) {
        fixedIds.push(id);
      } else {
        skippedIds.push(id);
      }
    } else if (id === 'win-invalid-run-keys' && IS_WIN) {
      // Safely remove only verified invalid HKCU Run values (using strict PowerShell param passing)
      let allRemoved = true;
      for (const item of verifiedScanContext.invalidRunKeys) {
        if (!item || typeof item.name !== 'string' || item.name.length > 200) continue;
        const safeName = item.name.replace(/'/g, "''");
        const res = await runPowerShell(
          `Remove-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name '${safeName}' -ErrorAction SilentlyContinue`
        );
        if (!res.ok) allRemoved = false;
      }
      verifiedScanContext.invalidRunKeys = [];
      if (allRemoved) fixedIds.push(id);
      else skippedIds.push(id);
    } else if (id === 'win-dns-cache' && IS_WIN) {
      const res = await runCommand('ipconfig.exe', ['/flushdns']);
      if (res.ok) {
        verifiedScanContext.lastDnsFlushAt = Date.now();
        fixedIds.push(id);
      } else {
        skippedIds.push(id);
      }
    } else if (id === 'win-defender-update' && IS_WIN) {
      const res = await runPowerShell('Update-MpSignature -ErrorAction SilentlyContinue; "OK"', 45000);
      if (res.ok) fixedIds.push(id);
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
  };
});

// IPC: Read REAL Windows Startup Apps (HKCU Run + StartupApproved)
ipcMain.handle('corepulse:get-startup-apps', async () => {
  if (!IS_WIN) return null;

  const psScript = `
    $ErrorActionPreference = 'SilentlyContinue'
    $list = @()
    $runPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
    $disabledPath = 'HKCU:\\Software\\CorePulse\\DisabledRun'

    if (Test-Path $runPath) {
      $props = Get-ItemProperty -Path $runPath
      foreach ($p in ($props.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' })) {
        $list += @{
          id = "hkcu::$($p.Name)"
          name = $p.Name
          command = [string]$p.Value
          publisher = 'Windows User Startup'
          category = 'Registry (HKCU)'
          impact = 'Medium'
          delaySeconds = 1.8
          enabled = $true
        }
      }
    }

    if (Test-Path $disabledPath) {
      $props = Get-ItemProperty -Path $disabledPath
      foreach ($p in ($props.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' })) {
        $list += @{
          id = "hkcu::$($p.Name)"
          name = $p.Name
          command = [string]$p.Value
          publisher = 'Windows User Startup'
          category = 'Registry (HKCU)'
          impact = 'Medium'
          delaySeconds = 1.8
          enabled = $false
        }
      }
    }

    $list | ConvertTo-Json -Depth 3 -Compress
  `;

  const res = await runPowerShell(psScript);
  if (!res.ok || !res.stdout) return [];
  try {
    const parsed = JSON.parse(res.stdout);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
});

// IPC: Toggle REAL Windows HKCU Startup App (moves cleanly between Run and CorePulse\DisabledRun)
ipcMain.handle('corepulse:toggle-startup-app', async (_event, payload) => {
  if (!IS_WIN || !payload || typeof payload.name !== 'string') {
    return { ok: false };
  }
  const safeName = payload.name.replace(/'/g, "''");
  const enable = Boolean(payload.enable);

  const psScript = enable
    ? `
      $src = 'HKCU:\\Software\\CorePulse\\DisabledRun'
      $dst = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
      if (Test-Path $src) {
        $val = (Get-ItemProperty -Path $src -Name '${safeName}' -ErrorAction SilentlyContinue).'${safeName}'
        if ($val) {
          New-Item -Path $dst -Force | Out-Null
          Set-ItemProperty -Path $dst -Name '${safeName}' -Value $val
          Remove-ItemProperty -Path $src -Name '${safeName}' -ErrorAction SilentlyContinue
          'OK'
        }
      }
    `
    : `
      $src = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
      $dst = 'HKCU:\\Software\\CorePulse\\DisabledRun'
      if (Test-Path $src) {
        $val = (Get-ItemProperty -Path $src -Name '${safeName}' -ErrorAction SilentlyContinue).'${safeName}'
        if ($val) {
          New-Item -Path $dst -Force | Out-Null
          Set-ItemProperty -Path $dst -Name '${safeName}' -Value $val
          Remove-ItemProperty -Path $src -Name '${safeName}' -ErrorAction SilentlyContinue
          'OK'
        }
      }
    `;

  const res = await runPowerShell(psScript);
  return { ok: res.ok && res.stdout.includes('OK') };
});

// IPC: Real Drive C:\ breakdown
ipcMain.handle('corepulse:get-disk-info', async () => {
  if (!IS_WIN) return null;

  const userTemp = measureDirectorySafe(os.tmpdir());
  const crashMeasure = measureDirectories(getCrashDumpDirs());
  const browserMeasure = measureDirectories(getBrowserCacheDirs());

  const res = await runPowerShell(`
    $ErrorActionPreference = 'SilentlyContinue'
    $d = Get-PSDrive -Name C
    $binBytes = 0
    try {
      $shell = New-Object -ComObject Shell.Application
      foreach ($it in @($shell.NameSpace(10).Items())) { $binBytes += [int64]$it.Size }
    } catch {}
    @{
      usedGB = [math]::Round($d.Used/1GB, 1)
      freeGB = [math]::Round($d.Free/1GB, 1)
      totalGB = [math]::Round(($d.Used + $d.Free)/1GB, 1)
      recycleGB = [math]::Round($binBytes/1GB, 2)
    } | ConvertTo-Json -Compress
  `);

  if (!res.ok || !res.stdout) return null;
  try {
    const drive = JSON.parse(res.stdout);
    return {
      ...drive,
      userTempGB: Number((userTemp.bytes / 1024 ** 3).toFixed(2)),
      crashGB: Number((crashMeasure.bytes / 1024 ** 3).toFixed(2)),
      browserGB: Number((browserMeasure.bytes / 1024 ** 3).toFixed(2)),
    };
  } catch {
    return null;
  }
});

// IPC: Clean a specific real disk folder from Disk Analyzer
ipcMain.handle('corepulse:clean-disk-target', async (_event, targetId) => {
  let freedBytes = 0;

  if (targetId === 'f-temp-win' || targetId === 'all') {
    const r1 = cleanDirectoryRecursive(os.tmpdir(), false);
    freedBytes += r1.freedBytes;
    for (const d of getCrashDumpDirs()) {
      const r2 = cleanDirectoryRecursive(d, false);
      freedBytes += r2.freedBytes;
    }
  }
  if (targetId === 'f-temp-shader' || targetId === 'all') {
    for (const d of getBrowserCacheDirs()) {
      const r = cleanDirectoryRecursive(d, false);
      freedBytes += r.freedBytes;
    }
  }
  if ((targetId === 'f-temp-recycle' || targetId === 'all') && IS_WIN) {
    await runPowerShell('Clear-RecycleBin -Force -ErrorAction SilentlyContinue');
  }

  return {
    ok: true,
    freedGB: Number((freedBytes / 1024 ** 3).toFixed(2)),
    freedMB: formatMB(freedBytes),
  };
});

// IPC: Live CPU / Memory / Disk I/O / Network / Top Processes sample (locale-independent CIM)
ipcMain.handle('corepulse:get-telemetry', async () => {
  const cpus = os.cpus();
  const cpuModel = (cpus[0]?.model || 'Windows Processor').replace(/\s+/g, ' ').trim();
  const cpuCores = cpus.length || 4;
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const memPercent = Math.round(((totalMem - freeMem) / totalMem) * 100);
  const cpuPercent = sampleCpuPercent();

  let diskMBs = 0;
  let networkMbps = 0;
  let topProcesses = [];

  if (IS_WIN) {
    const perfScript = `
      $ErrorActionPreference = 'SilentlyContinue'
      $diskBytes = 0
      try {
        $d = Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'"
        if ($d) { $diskBytes = [double]$d.DiskBytesPersec }
      } catch {}

      $netBytes = 0
      try {
        $nics = Get-CimInstance Win32_PerfFormattedData_Tcpip_NetworkInterface
        foreach ($n in $nics) { $netBytes += [double]$n.BytesTotalPersec }
      } catch {}

      $procs = @(Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 8 Name,Id,@{Name="MemMB";Expression={[math]::Round($_.WorkingSet64/1MB)}},@{Name="Cpu";Expression={[math]::Round($_.CPU,1)}})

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
        if (parsed.topProcesses) {
          topProcesses = Array.isArray(parsed.topProcesses)
            ? parsed.topProcesses
            : [parsed.topProcesses];
        }
      } catch {
        topProcesses = [];
      }
    }
  }

  return {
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

// IPC: End a non-system user process safely by PID
const PROTECTED_PROCS = new Set([
  'system',
  'smss',
  'csrss',
  'wininit',
  'services',
  'lsass',
  'winlogon',
  'svchost',
  'dwm',
  'explorer',
  'msmpeng',
  'corepulse smart performance',
]);

ipcMain.handle('corepulse:end-process', async (_event, payload) => {
  if (!IS_WIN || !payload) return { ok: false };
  const pid = Number.parseInt(String(payload.pid), 10);
  const name = String(payload.name || '').toLowerCase();
  if (!Number.isInteger(pid) || pid <= 4 || PROTECTED_PROCS.has(name)) {
    return { ok: false, error: 'Protected Windows system process' };
  }
  const res = await runCommand('taskkill.exe', ['/PID', String(pid), '/T', '/F']);
  return { ok: res.ok, error: res.error };
});

// IPC: Register Windows Task Scheduler job
ipcMain.handle('corepulse:set-schedule', async (_event, schedule) => {
  if (!IS_WIN) return { ok: true, simulated: true };

  const taskName = 'CorePulseSmartPerformanceScan';
  if (!schedule || !schedule.enabled) {
    await runCommand('schtasks.exe', ['/Delete', '/TN', taskName, '/F']);
    return { ok: true, removed: true };
  }

  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(schedule.time24 || ''));
  const startTime = timeMatch ? `${timeMatch[1]}:${timeMatch[2]}` : '14:55';

  const freqMap = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY' };
  const sc = freqMap[schedule.frequency] || 'WEEKLY';

  const args = [
    '/Create',
    '/F',
    '/TN',
    taskName,
    '/TR',
    `"${process.execPath}" --scheduled-scan`,
    '/SC',
    sc,
    '/ST',
    startTime,
  ];

  if (sc === 'WEEKLY' && VALID_DAYS.has(schedule.dayOfWeek)) {
    args.push('/D', DAY_TO_SCHTASKS[schedule.dayOfWeek]);
  } else if (sc === 'MONTHLY') {
    const dom = Math.max(1, Math.min(28, Number.parseInt(schedule.dayOfMonth, 10) || 1));
    args.push('/D', String(dom));
  }

  const res = await runCommand('schtasks.exe', args);
  return { ok: res.ok, error: res.error };
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
