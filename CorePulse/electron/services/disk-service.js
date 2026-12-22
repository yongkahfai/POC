'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runPowerShell, runCommand } = require('./run-command.cjs');
const {
  measureDirectoryWithFiles,
  measureDirectoriesWithFiles,
  deleteEnumeratedFiles,
  getBrowserCacheDirs,
  getCrashDumpDirs,
  formatMB,
  verifySafeDirectoryRoot,
  verifyRealPathInsideRoot,
  evaluateRecycleBinResult,
  evaluateDiskCleanOutcome,
} = require('../coreRules.cjs');

const MAX_SCAN_ENTRIES_PER_ROOT = 8000;

/**
 * Build the disk service. Returns an object with disk info, clean, large files, trash methods.
 * Also maintains the diskSnapshotByTarget state.
 */
function createDiskService() {
  // Latest Disk Analyzer enumerated paths
  const diskSnapshotByTarget = {
    'f-temp-win': { files: [], roots: [], capHit: false },
    'f-temp-shader': { files: [], roots: [], capHit: false },
    'f-temp-recycle': { bytes: 0, count: 0 },
  };

  return {
    /**
     * Get Drive C:\ breakdown and temp/cache/recycle measurements.
     * @returns {Promise<Object|null>}
     */
    async getDiskInfo() {
      if (process.platform !== 'win32') return null;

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
    },

    /**
     * Clean a disk target (temp folders and/or recycle bin).
     * @param {string} targetId - 'f-temp-win', 'f-temp-shader', 'f-temp-recycle', or 'all'
     * @returns {Promise<{ok, partial, error, freedGB, freedMB, removedFiles, skippedFiles}>}
     */
    async cleanDiskTarget(targetId) {
      let freedBytes = 0;
      let removedFiles = 0;
      let alreadyGoneFiles = 0;
      let skippedFiles = 0;
      let recycleEmptied = false;
      let recycleRequested = false;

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

      if ((targetId === 'f-temp-recycle' || targetId === 'all') && process.platform === 'win32') {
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
    },

    /**
     * Scan for large files (>50MB) in user folders.
     * @param {number} minSizeMB - Minimum size in MB
     * @returns {Promise<{scannedCount: number, files: Array}>}
     */
    async scanLargeFiles(minSizeMB = 50) {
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
    },

    /**
     * Trash a file (move to Recycle Bin).
     * @param {string} filePath
     * @param {Object} shell - Electron shell (for trashItem/showItemInFolder)
     * @returns {Promise<{ok, freedMB?, error?}>}
     */
    async trashFile(filePath, shell) {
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
    },

    /**
     * Show a file in its containing folder.
     * @param {string} filePath
     * @param {Object} shell - Electron shell
     * @returns {Promise<{ok: boolean}>}
     */
    showInFolder(filePath, shell) {
      if (typeof filePath !== 'string' || !filePath || !fs.existsSync(filePath)) {
        return { ok: false };
      }
      shell.showItemInFolder(filePath);
      return { ok: true };
    },

    /**
     * Get the disk snapshot for a target (for testing/inspection).
     */
    getSnapshot(targetId) {
      return diskSnapshotByTarget[targetId] || null;
    },
  };
}

/**
 * Re-measure the live Windows Recycle Bin right before emptying.
 * @returns {Promise<{emptied, freedBytes, removedCount, error}>}
 */
async function emptyLiveRecycleBin() {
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

module.exports = {
  createDiskService,
};
