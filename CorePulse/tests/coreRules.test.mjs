import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const rules = require('../electron/coreRules.cjs');

test('Fix 1: resolveRunCommandExecutable preserves unquoted paths with spaces', () => {
  const existing = new Set([
    'C:\\Program Files\\Vendor\\My App\\agent.exe',
    'C:\\Users\\Alex\\AppData\\Local\\Discord\\Update.exe',
  ]);
  const fileExists = (p) => existing.has(p);
  const env = {
    LOCALAPPDATA: 'C:\\Users\\Alex\\AppData\\Local',
  };

  // Unquoted path with spaces + arguments must NOT be flagged orphaned
  const unquoted = rules.resolveRunCommandExecutable(
    'C:\\Program Files\\Vendor\\My App\\agent.exe --minimized /silent',
    { env, fileExists }
  );
  assert.equal(unquoted.exists, true);
  assert.equal(unquoted.isOrphaned, false);
  assert.equal(unquoted.resolvedPath, 'C:\\Program Files\\Vendor\\My App\\agent.exe');

  // Quoted path with %LOCALAPPDATA% expansion
  const quoted = rules.resolveRunCommandExecutable(
    '"%LOCALAPPDATA%\\Discord\\Update.exe" --processStart Discord.exe',
    { env, fileExists }
  );
  assert.equal(quoted.exists, true);
  assert.equal(quoted.isOrphaned, false);
  assert.equal(quoted.resolvedPath, 'C:\\Users\\Alex\\AppData\\Local\\Discord\\Update.exe');

  // Truly missing local executable IS flagged orphaned
  const missing = rules.resolveRunCommandExecutable(
    'C:\\Program Files\\Removed App\\gone.exe --autostart',
    { env, fileExists }
  );
  assert.equal(missing.exists, false);
  assert.equal(missing.isOrphaned, true);
  assert.equal(missing.resolvedPath, 'C:\\Program Files\\Removed App\\gone.exe');

  // Non-local / shell command without drive letter is NOT falsely flagged orphaned
  const commandOnly = rules.resolveRunCommandExecutable('rundll32.exe shell32.dll,Control_RunDLL', {
    env,
    fileExists,
  });
  assert.equal(commandOnly.isOrphaned, false);
});

test('Fix 1, 5, 6: evaluateRepairOutcome never marks failed or zero-op repairs as fixed', () => {
  // File cleanup: all locked (0 removed) -> NOT fixed
  assert.equal(rules.evaluateRepairOutcome('file-cleanup', { removedFiles: 0 }).fixed, false);
  assert.equal(rules.evaluateRepairOutcome('file-cleanup', { removedFiles: 4 }).fixed, true);

  // Broken shortcuts: empty snapshot -> NOT fixed
  assert.equal(
    rules.evaluateRepairOutcome('broken-shortcuts', {
      eligibleChecked: 0,
      removedCount: 0,
      noLongerBrokenCount: 0,
      failedDeletes: 0,
    }).fixed,
    false
  );

  // Broken shortcuts: failed delete -> NOT fixed
  assert.equal(
    rules.evaluateRepairOutcome('broken-shortcuts', {
      eligibleChecked: 2,
      removedCount: 1,
      noLongerBrokenCount: 0,
      failedDeletes: 1,
    }).fixed,
    false
  );

  // Broken shortcuts: all deleted cleanly -> fixed
  assert.equal(
    rules.evaluateRepairOutcome('broken-shortcuts', {
      eligibleChecked: 2,
      removedCount: 2,
      noLongerBrokenCount: 0,
      failedDeletes: 0,
    }).fixed,
    true
  );

  // Invalid Run keys: partial verification -> NOT fixed
  assert.equal(
    rules.evaluateRepairOutcome('invalid-run-keys', {
      targetCount: 2,
      verifiedAbsentCount: 1,
    }).fixed,
    false
  );
  assert.equal(
    rules.evaluateRepairOutcome('invalid-run-keys', {
      targetCount: 2,
      verifiedAbsentCount: 2,
    }).fixed,
    true
  );

  // Recycle Bin: failed empty -> NOT fixed
  assert.equal(rules.evaluateRepairOutcome('recycle-bin', { emptySucceeded: false }).fixed, false);
  assert.equal(rules.evaluateRepairOutcome('recycle-bin', { emptySucceeded: true }).fixed, true);
});

test('Fix 2: protected process denylist & CPU delta calculations', () => {
  assert.equal(rules.isProtectedProcess('sihost', 4200), true);
  assert.equal(rules.isProtectedProcess('ShellExperienceHost.exe', 5112), true);
  assert.equal(rules.isProtectedProcess('StartMenuExperienceHost', 6100), true);
  assert.equal(rules.isProtectedProcess('ctfmon', 7100), true);
  assert.equal(rules.isProtectedProcess('SearchHost', 8100), true);
  assert.equal(rules.isProtectedProcess('notepad', 4), true); // PID <= 4 always protected
  assert.equal(rules.isProtectedProcess('notepad', 9900), false);

  // Zero delta returns null instead of fake 5%
  const snapA = [{ times: { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 } }];
  assert.equal(rules.computeSystemCpuPercent(snapA, snapA), null);

  // Non-zero delta returns accurate percentage
  const snapB = [{ times: { user: 130, nice: 0, sys: 70, idle: 900, irq: 0 } }];
  assert.equal(rules.computeSystemCpuPercent(snapA, snapB), 50);

  // Per-process CPU delta
  assert.equal(rules.computeProcessCpuPercent(null, 12.0, 2.0, 4), null);
  assert.equal(rules.computeProcessCpuPercent(10.0, 12.0, 2.0, 4), 25.0);
});

test('Fix 3: Task Scheduler XML & schedule failure rollback', () => {
  const xml = rules.buildTaskSchedulerXml(
    {
      enabled: true,
      frequency: 'weekly',
      dayOfWeek: 'Wed',
      dayOfMonth: 1,
      time24: '15:30',
      pluggedInOnly: true,
    },
    'C:\\Program Files\\CorePulse\\CorePulse Smart Performance.exe'
  );
  assert.match(xml, /<DisallowStartIfOnBatteries>true<\/DisallowStartIfOnBatteries>/);
  assert.match(xml, /<Wednesday \/>/);
  assert.match(xml, /<Arguments>--scheduled-scan<\/Arguments>/);

  const parsed = rules.parseTaskSchedulerXml(xml);
  assert.deepEqual(parsed, {
    enabled: true,
    frequency: 'weekly',
    dayOfWeek: 'Wed',
    dayOfMonth: 1,
    time24: '15:30',
    pluggedInOnly: true,
  });

  // Failed create/delete preserves previous UI schedule state
  const prev = {
    enabled: false,
    frequency: 'weekly',
    dayOfWeek: 'Wed',
    dayOfMonth: 1,
    time24: '14:55',
    pluggedInOnly: true,
  };
  const requested = { ...prev, enabled: true };
  const failed = rules.applyScheduleTransition(prev, requested, {
    ok: false,
    error: 'Access is denied.',
  });
  assert.equal(failed.accepted, false);
  assert.equal(failed.schedule.enabled, false);

  const succeeded = rules.applyScheduleTransition(prev, requested, { ok: true });
  assert.equal(succeeded.accepted, true);
  assert.equal(succeeded.schedule.enabled, true);
});

test('Fix 4 & 7: category aggregation distinguishes not-scanned & unavailable from all-clear', () => {
  const withUnscanned = rules.evaluateCategorySummary([
    { id: 'browser-bottlenecks', checkStatus: 'scanned', findings: [] },
    { id: 'network-adapter', checkStatus: 'not-scanned', findings: [] },
  ]);
  assert.equal(withUnscanned.isAllClear, false);
  assert.equal(withUnscanned.status, 'partial');
  assert.equal(withUnscanned.notScannedCount, 1);

  const withUnavailable = rules.evaluateCategorySummary([
    { id: 'defender-firewall', checkStatus: 'unavailable', findings: [] },
    { id: 'startup-threats', checkStatus: 'not-scanned', findings: [] },
  ]);
  assert.equal(withUnavailable.isAllClear, false);
  assert.equal(withUnavailable.unavailableCount, 1);

  const allScannedClean = rules.evaluateCategorySummary([
    { id: 'accumulated-junk', checkStatus: 'scanned', findings: [] },
    { id: 'registry-errors', checkStatus: 'scanned', findings: [] },
  ]);
  assert.equal(allScannedClean.isAllClear, true);
  assert.equal(allScannedClean.status, 'all-clear');
});

test('Fix 9: Windows StartupApproved 12-byte format', () => {
  const enabledBytes = rules.buildStartupApprovedBytes(true);
  assert.equal(enabledBytes.length, 12);
  assert.equal(enabledBytes[0], 0x02);
  assert.equal(rules.isStartupApprovedEnabled(enabledBytes), true);

  const disabledBytes = rules.buildStartupApprovedBytes(false, 1700000000000);
  assert.equal(disabledBytes.length, 12);
  assert.equal(disabledBytes[0], 0x03);
  assert.equal(rules.isStartupApprovedEnabled(disabledBytes), false);
});

test('Fix 14: Electron navigation allowlist blocks external URLs', () => {
  const opts = {
    indexHtmlPath: '/app/dist/index.html',
    devServerUrl: 'http://localhost:3000',
  };
  assert.equal(rules.isAllowedNavigationUrl('file:///app/dist/index.html', opts), true);
  assert.equal(rules.isAllowedNavigationUrl('file:///app/dist/index.html#top', opts), true);
  assert.equal(rules.isAllowedNavigationUrl('http://localhost:3000/', opts), true);
  assert.equal(rules.isAllowedNavigationUrl('https://evil.example.com/', opts), false);
  assert.equal(rules.isAllowedNavigationUrl('file:///etc/passwd', opts), false);
});

test('Review Item 2: verifyRealPathInsideRoot blocks symlinks, ancestor symlinked dirs, and NTFS junctions', () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corepulse-realpath-'));
  const rootDir = path.join(baseDir, 'allowed-root');
  const outsideDir = path.join(baseDir, 'outside-target');
  try {
    fs.mkdirSync(path.join(rootDir, 'nested'), { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    const safeFile = path.join(rootDir, 'nested', 'cache.tmp');
    const outsideFile = path.join(outsideDir, 'secret.txt');
    fs.writeFileSync(safeFile, 'ok');
    fs.writeFileSync(outsideFile, 'secret');

    // 1. Real nested file strictly inside root -> allowed
    assert.deepEqual(rules.verifyRealPathInsideRoot(safeFile, rootDir), {
      ok: true,
      reason: 'verified',
    });

    // 2. Real nested directory with expectDirectory: true -> allowed
    assert.deepEqual(
      rules.verifyRealPathInsideRoot(path.join(rootDir, 'nested'), rootDir, {
        expectDirectory: true,
      }),
      { ok: true, reason: 'verified' }
    );

    // 3. Direct file symlink pointing outside root -> blocked
    const directSymlink = path.join(rootDir, 'direct-link.tmp');
    fs.symlinkSync(outsideFile, directSymlink);
    assert.deepEqual(rules.verifyRealPathInsideRoot(directSymlink, rootDir), {
      ok: false,
      reason: 'target-symlink',
    });

    // 4. Intermediate symlinked directory pointing outside root -> blocked
    const linkedSubdir = path.join(rootDir, 'linked-dir');
    fs.symlinkSync(outsideDir, linkedSubdir);
    assert.deepEqual(
      rules.verifyRealPathInsideRoot(path.join(linkedSubdir, 'secret.txt'), rootDir),
      {
        ok: false,
        reason: 'ancestor-reparse-point',
      }
    );

    // 5. Simulated Windows NTFS directory junction (lstat says directory, realpath escapes root)
    const junctionDir = path.join(rootDir, 'junction-dir');
    const junctionFile = path.join(junctionDir, 'secret.txt');
    const fakeFs = {
      lstatSync(p) {
        if (p === junctionDir) {
          return {
            isSymbolicLink: () => false,
            isDirectory: () => true,
            isFile: () => false,
          };
        }
        return {
          isSymbolicLink: () => false,
          isDirectory: () => false,
          isFile: () => true,
        };
      },
      realpathSync(p) {
        if (p === path.resolve(rootDir)) return path.resolve(rootDir);
        if (p === junctionDir) return path.resolve(outsideDir);
        if (p === junctionFile) return path.resolve(outsideFile);
        return p;
      },
    };
    assert.deepEqual(rules.verifyRealPathInsideRoot(junctionFile, rootDir, { fs: fakeFs }), {
      ok: false,
      reason: 'ancestor-junction-escape',
    });
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test('Review Items 2 & 3: partial file cleanup and Recycle Bin disk clean outcome semantics', () => {
  // Partial cleanup stays open (fixed: false, partial: true)
  const partialCleanup = rules.evaluateRepairOutcome('file-cleanup', {
    removedFiles: 5,
    skippedFiles: 3,
  });
  assert.deepEqual(partialCleanup, {
    fixed: false,
    partial: true,
    reason: 'partially-cleaned',
  });

  // Clean 'all' disk cleanup fails when Recycle Bin fails even if temp files were deleted
  const allRecycleFailed = rules.evaluateDiskCleanOutcome('all', {
    removedFiles: 12,
    skippedFiles: 0,
    recycleRequested: true,
    recycleEmptied: false,
  });
  assert.equal(allRecycleFailed.ok, false);
  assert.equal(allRecycleFailed.partial, true);

  // Clean 'all' disk cleanup fails as partial when some temp files remain locked
  const allPartialLocked = rules.evaluateDiskCleanOutcome('all', {
    removedFiles: 12,
    skippedFiles: 2,
    recycleRequested: true,
    recycleEmptied: true,
  });
  assert.equal(allPartialLocked.ok, false);
  assert.equal(allPartialLocked.partial, true);

  // Clean 'all' disk cleanup succeeds when zero skipped and Recycle Bin emptied
  const allClean = rules.evaluateDiskCleanOutcome('all', {
    removedFiles: 12,
    skippedFiles: 0,
    recycleRequested: true,
    recycleEmptied: true,
  });
  assert.deepEqual(allClean, { ok: true, partial: false, error: null });

  // Recycle-only target fails when empty failed
  assert.equal(
    rules.evaluateDiskCleanOutcome('f-temp-recycle', {
      recycleRequested: true,
      recycleEmptied: false,
    }).ok,
    false
  );
  assert.equal(
    rules.evaluateDiskCleanOutcome('f-temp-recycle', {
      recycleRequested: true,
      recycleEmptied: true,
    }).ok,
    true
  );

  // Single folder target marks partial when files remain locked
  const folderPartial = rules.evaluateDiskCleanOutcome('f-temp-win', {
    removedFiles: 4,
    skippedFiles: 1,
  });
  assert.equal(folderPartial.ok, false);
  assert.equal(folderPartial.partial, true);
});

test('Review Item 4 & Elevation: fail-closed AC power check and RunLevel HighestAvailable XML', () => {
  // AC-not-required always allows even if power query fails
  assert.equal(rules.shouldRunOnCurrentPower(false, { ok: false, stdout: '' }).allow, true);

  // AC-required allows ONLY explicit Online
  assert.equal(rules.shouldRunOnCurrentPower(true, { ok: true, stdout: 'Online\r\n' }).allow, true);

  // AC-required skips Offline as battery
  const offline = rules.shouldRunOnCurrentPower(true, { ok: true, stdout: 'Offline' });
  assert.equal(offline.allow, false);
  assert.equal(offline.status, 'skipped-on-battery');

  // AC-required fails closed on Unknown, empty stdout, or failed command
  for (const res of [
    { ok: true, stdout: 'Unknown' },
    { ok: true, stdout: '' },
    { ok: false, stdout: 'Online' },
    null,
  ]) {
    const decision = rules.shouldRunOnCurrentPower(true, res);
    assert.equal(decision.allow, false);
    assert.equal(decision.status, 'skipped-power-unknown');
  }

  // Task Scheduler XML RunLevel HighestAvailable only emitted when runHighest: true
  const baseSchedule = {
    enabled: true,
    frequency: 'daily',
    dayOfWeek: 'Wed',
    dayOfMonth: 1,
    time24: '14:55',
    pluggedInOnly: false,
  };
  const standardXml = rules.buildTaskSchedulerXml(baseSchedule, 'C:\\CorePulse.exe');
  assert.doesNotMatch(standardXml, /<RunLevel>HighestAvailable<\/RunLevel>/);

  const elevatedXml = rules.buildTaskSchedulerXml(baseSchedule, 'C:\\CorePulse.exe', {
    runHighest: true,
  });
  assert.match(elevatedXml, /<RunLevel>HighestAvailable<\/RunLevel>/);
});

