'use strict';

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { runPowerShell } = require('./run-command.cjs');
const {
  resolveRunCommandExecutable,
  formatMB,
  formatMBLabel,
  measureDirectoryWithFiles,
  measureDirectoriesWithFiles,
  getCrashDumpDirs,
  getBrowserCacheDirs,
} = require('../coreRules.cjs');

const MAX_SCAN_ENTRIES_PER_ROOT = 8000;

/**
 * Build the scan service. Returns an object with performSystemScan and cancellation support.
 */
function createScanService() {
  let nextScanSeq = 1;
  let activeScanId = null;
  const cancelledScanIds = new Set();
  const scanSnapshots = new Map();
  let latestScanId = null;

  return {
    /**
     * Get the next scan ID and mark it active.
     * @returns {number}
     */
    nextScanId() {
      const id = nextScanSeq++;
      activeScanId = id;
      return id;
    },

    /**
     * Check if a scan has been cancelled.
     * @param {number} scanId
     * @returns {boolean}
     */
    isCancelled(scanId) {
      return cancelledScanIds.has(scanId) || activeScanId !== scanId;
    },

    /**
     * Cancel a scan.
     * @param {number} scanId
     * @returns {{ok: boolean, cancelledScanId?: number}}
     */
    cancelScan(scanId) {
      const targetId = typeof scanId === 'number' ? scanId : activeScanId;
      if (targetId !== null && targetId !== undefined) {
        cancelledScanIds.add(targetId);
        if (activeScanId === targetId) {
          activeScanId = null;
        }
        return { ok: true, cancelledScanId: targetId };
      }
      return { ok: false };
    },

    /**
     * Clear cancelled state for a completed scan.
     * @param {number} scanId
     */
    clearCancelled(scanId) {
      cancelledScanIds.delete(scanId);
    },

    /**
     * Store a scan snapshot.
     * @param {number} scanId
     * @param {Object} snapshot
     */
    storeSnapshot(scanId, snapshot) {
      scanSnapshots.set(scanId, Object.freeze(snapshot));
      latestScanId = scanId;
      if (scanSnapshots.size > 5) {
        const oldestKey = scanSnapshots.keys().next().value;
        if (oldestKey !== scanId) scanSnapshots.delete(oldestKey);
      }
    },

    /**
     * Get a stored scan snapshot.
     * @param {number} scanId
     * @returns {Object|null}
     */
    getSnapshot(scanId) {
      return scanSnapshots.get(scanId) || null;
    },

    /**
     * Get the latest scan ID.
     * @returns {number|null}
     */
    getLatestScanId() {
      return latestScanId;
    },

    /**
     * Perform a full real Windows diagnostic scan across the 7 implemented modules.
     * @returns {Promise<Object|null>} null if cancelled
     */
    async performSystemScan(scanId) {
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
        'usability-issues': process.platform === 'win32' ? 'scanned' : 'unavailable',
        'windows-settings': process.platform === 'win32' ? 'scanned' : 'unavailable',
        'system-errors': process.platform === 'win32' ? 'scanned' : 'unavailable',
        'registry-errors': process.platform === 'win32' ? 'scanned' : 'unavailable',
        'browser-bottlenecks': 'scanned',
        'defender-firewall': process.platform === 'win32' ? 'scanned' : 'unavailable',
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
      if (this.isCancelled(scanId)) return null;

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
      if (this.isCancelled(scanId)) return null;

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
      if (this.isCancelled(scanId)) return null;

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

      if (process.platform === 'win32') {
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
        if (this.isCancelled(scanId)) return null;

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
                const inspected = Number(audit.shortcutsInspected || 0);
                // Shortcut inspection stops at 250 roots and results are capped at 25 entries.
                const truncated = inspected >= 250 || brokenList.length >= 25;
                findingsByModule['usability-issues'].push({
                  id: 'win-broken-shortcuts',
                  label: 'Broken Desktop & Start Menu Shortcuts',
                  location: brokenList[0].shortcutPath || 'Desktop / Start Menu',
                  detail: `${brokenList.length} verified shortcut${brokenList.length === 1 ? '' : 's'} on fixed local drives point to missing targets.${truncated ? ' Inspection was capped at 250 shortcuts and results are capped at 25 entries; run another scan after cleaning to confirm every shortcut is resolved.' : ''}`,
                  impactLabel: `${brokenList.length} broken ${brokenList.length === 1 ? 'link' : 'links'}`,
                  severity: 'low',
                  selected: true,
                  resolved: false,
                  truncated,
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

      if (this.isCancelled(scanId)) {
        return null;
      }

      this.storeSnapshot(scanId, snapshot);
      if (scanId === activeScanId) {
        activeScanId = null;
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
    },
  };
}

module.exports = {
  createScanService,
};
