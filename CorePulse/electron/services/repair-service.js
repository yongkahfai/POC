'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { runPowerShell } = require('./run-command.cjs');
const {
  resolveRunCommandExecutable,
  evaluateRepairOutcome,
  formatMB,
  verifyRealPathInsideRoot,
} = require('../coreRules.cjs');

/**
 * Build the repair service. Returns methods for applying per-finding repairs.
 */
function createRepairService() {
  // Reference to scan service for snapshot access
  let scanServiceRef = null;
  let latestScanId = null;

  return {
    /**
     * Inject scan service reference for snapshot access.
     * @param {Object} scanService - Must have getSnapshot(scanId) method
     * @param {number|null} latestId
     */
    setScanService(scanService, latestId) {
      scanServiceRef = scanService;
      latestScanId = latestId;
    },

    /**
     * Apply repair for a list of finding IDs.
     * @param {string[]} findingIds
     * @param {number|null} requestedScanId
     * @returns {Promise<Object>}
     */
    async applyRepair(findingIds, requestedScanId) {
      const snapshot = scanServiceRef && typeof scanServiceRef.getSnapshot === 'function'
        ? scanServiceRef.getSnapshot(requestedScanId)
        : null;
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
            const res = this.deleteFileCleanup(
              snapshot.pending.userTempFiles,
              [snapshot.userTempRoot]
            );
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
            const res = this.deleteFileCleanup(
              snapshot.pending.crashFiles,
              snapshot.crashRoots
            );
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
            const res = this.deleteFileCleanup(
              snapshot.pending.browserFiles,
              snapshot.browserRoots
            );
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
          } else if (id === 'win-recycle-bin' && process.platform === 'win32') {
            const binRes = await this.emptyLiveRecycleBin();
            const outcome = evaluateRepairOutcome('recycle-bin', {
              emptySucceeded: binRes.emptied,
            });
            if (outcome.fixed) {
              totalReclaimedBytes += binRes.freedBytes;
              totalRemovedFiles += binRes.removedCount;
              fixedIds.push(id);
            } else {
              skippedIds.push(id);
            }
          } else if (id === 'win-broken-shortcuts') {
            const res = await this.repairBrokenShortcuts(snapshot.brokenShortcuts);
            totalRemovedFiles += res.removedCount;
            totalLockedFiles += res.failedDeletes;
            const outcome = evaluateRepairOutcome('broken-shortcuts', {
              eligibleChecked: res.eligibleChecked,
              removedCount: res.removedCount,
              noLongerBrokenCount: res.noLongerBrokenCount,
              failedDeletes: res.failedDeletes,
            });
            if (outcome.fixed) fixedIds.push(id);
            else skippedIds.push(id);
          } else if (id === 'win-invalid-run-keys' && process.platform === 'win32') {
            const res = await this.repairInvalidRunKeys(snapshot.invalidRunKeys);
            totalRemovedFiles += res.removedCount;
            removedRunKeys.push(...res.removedRunKeys);
            const outcome = evaluateRepairOutcome('invalid-run-keys', {
              targetCount: res.targetCount,
              verifiedAbsentCount: res.verifiedAbsentCount,
              readFailures: res.readFailures,
            });
            if (outcome.fixed) fixedIds.push(id);
            else skippedIds.push(id);
          } else if (id === 'win-defender-update' && process.platform === 'win32') {
            const res = await this.updateDefender();
            const outcome = evaluateRepairOutcome('defender-update', {
              updated: res.updated,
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
        // Snapshot mutations are intentional; no cleanup needed here
      }
    },

    /**
     * Delete enumerated files from a safe root.
     */
    deleteFileCleanup(filePaths, allowedRoots) {
      let freedBytes = 0;
      let removedFiles = 0;
      let alreadyGoneFiles = 0;
      let skippedFiles = 0;
      const remainingFiles = [];
      const roots = Array.isArray(allowedRoots) ? allowedRoots.filter(Boolean) : [];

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
        } catch (err) {
          if (err && err.code === 'ENOENT') {
            alreadyGoneFiles += 1;
          } else {
            skippedFiles += 1;
            remainingFiles.push(filePath);
          }
        }
      }

      return { freedBytes, removedFiles, alreadyGoneFiles, skippedFiles, remainingFiles };
    },

    /**
     * Repair broken shortcuts with live drive re-verification.
     */
    async repairBrokenShortcuts(brokenShortcuts) {
      let eligibleChecked = 0;
      let removedCount = 0;
      let noLongerBrokenCount = 0;
      let failedDeletes = 0;

      for (const item of brokenShortcuts) {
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

        const shortcutCheck = verifyRealPathInsideRoot(shortcutPath, rootDir);
        if (!shortcutCheck.ok) {
          if (shortcutCheck.reason === 'already-gone') {
            noLongerBrokenCount += 1;
          } else {
            failedDeletes += 1;
          }
          continue;
        }

        if (process.platform === 'win32') {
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
            failedDeletes += 1;
            continue;
          }
          if (liveTarget.targetExists) {
            noLongerBrokenCount += 1;
            continue;
          }
        } else if (fs.existsSync(targetPath)) {
          noLongerBrokenCount += 1;
          continue;
        }

        try {
          await shellTrashItem(shortcutPath);
          removedCount += 1;
        } catch {
          try {
            fs.unlinkSync(shortcutPath);
            removedCount += 1;
          } catch {
            failedDeletes += 1;
          }
        }
      }

      return { eligibleChecked, removedCount, noLongerBrokenCount, failedDeletes };
    },

    /**
     * Repair invalid Run keys with confirmed-absence verification.
     */
    async repairInvalidRunKeys(invalidRunKeys) {
      const targets = invalidRunKeys.filter(
        (item) => item && typeof item.name === 'string' && item.name.length > 0 && item.name.length <= 200
      );
      let verifiedAbsentCount = 0;
      let readFailures = 0;
      let removedCount = 0;
      const removedRunKeys = [];

      for (const item of targets) {
        const readRes = await runPowerShell(
          `
            $p = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
            $n = $env:CP_KEY_NAME
            try {
              $v = Get-ItemPropertyValue -Path $p -Name $n -ErrorAction Stop
              @{ exists = $true; value = [string]$v; readOk = $true } | ConvertTo-Json -Compress
            } catch {
              $msg = $_.Exception.Message
              @{ exists = $false; value = ''; readOk = $false; error = $msg } | ConvertTo-Json -Compress
            }
          `,
          10000,
          { CP_KEY_NAME: item.name }
        );

        let currentState = null;
        try {
          currentState = JSON.parse(readRes.stdout || '{}');
        } catch {
          readFailures += 1;
          continue;
        }
        if (!currentState || currentState.readOk !== true) {
          readFailures += 1;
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
          removedCount += 1;
          removedRunKeys.push({
            name: item.name,
            command: currentState.value,
            resolvedPath: recheck.resolvedPath,
          });
        }
      }

      return { targetCount: targets.length, verifiedAbsentCount, readFailures, removedCount, removedRunKeys };
    },

    /**
     * Update Windows Defender definitions.
     */
    async updateDefender() {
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
      return { updated: res.ok && res.stdout.includes('OK') };
    },

    /**
     * Empty the live Windows Recycle Bin.
     */
    async emptyLiveRecycleBin() {
      if (process.platform !== 'win32') {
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
        const clearExecuted = Boolean(parsed.clearExecuted);
        const clearSucceeded = Boolean(parsed.clearSucceeded);
        const afterCount = Number(parsed.afterCount);
        const emptied =
          clearExecuted && clearSucceeded && Number.isFinite(afterCount) && afterCount === 0;
        return {
          emptied,
          freedBytes: emptied ? Math.max(0, Number(parsed.beforeBytes || 0)) : 0,
          removedCount: emptied ? Math.max(0, Number(parsed.beforeCount || 0)) : 0,
          error: emptied
            ? null
            : parsed.error || 'Windows Recycle Bin could not be verified as emptied.',
        };
      } catch {
        return {
          emptied: false,
          freedBytes: 0,
          removedCount: 0,
          error: 'Unreadable response while emptying Windows Recycle Bin.',
        };
      }
    },
  };
}

let shellTrashItem = null;

/**
 * Set the shell.trashItem reference from Electron's shell module.
 * @param {Object} shell - Electron shell module
 */
function setShell(shell) {
  shellTrashItem = shell;
}

module.exports = {
  createRepairService,
  setShell,
};
