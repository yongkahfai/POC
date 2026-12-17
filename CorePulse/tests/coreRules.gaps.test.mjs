import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(import.meta.url);
const rules = require('../electron/coreRules.cjs');

const WEEKDAYS = [
  ['Mon', 'Monday'],
  ['Tue', 'Tuesday'],
  ['Wed', 'Wednesday'],
  ['Thu', 'Thursday'],
  ['Fri', 'Friday'],
  ['Sat', 'Saturday'],
  ['Sun', 'Sunday'],
];

test('path parsing: env expansion and Run command resolution', () => {
  const env = {
    LOCALAPPDATA: 'C:\\Users\\Alex\\AppData\\Local',
    ProgramFiles: 'C:\\Program Files',
  };
  assert.equal(
    rules.expandWindowsEnvVars('%localappdata%\\Discord\\Update.exe', env),
    'C:\\Users\\Alex\\AppData\\Local\\Discord\\Update.exe'
  );
  assert.equal(rules.expandWindowsEnvVars('%NO_SUCH_VAR%\\app.exe', env), '%NO_SUCH_VAR%\\app.exe');
  assert.equal(rules.expandWindowsEnvVars('plain-command', env), 'plain-command');
  assert.equal(rules.expandWindowsEnvVars('', env), '');

  const existing = new Set([
    'C:\\Program Files\\Vendor\\app.exe',
    'C:\\Tools\\cleaner.exe',
  ]);
  const fileExists = (candidate) => existing.has(candidate);

  const spaced = rules.resolveRunCommandExecutable(
    'C:\\Program Files\\Vendor\\app.exe --minimized',
    { env, fileExists }
  );
  assert.equal(spaced.isOrphaned, false);
  assert.equal(spaced.resolvedPath, 'C:\\Program Files\\Vendor\\app.exe');

  const quotedMissing = rules.resolveRunCommandExecutable(
    '"C:\\Program Files\\Gone\\app.exe" --flag',
    { env, fileExists }
  );
  assert.equal(quotedMissing.isLocalDrivePath, true);
  assert.equal(quotedMissing.exists, false);
  assert.equal(quotedMissing.isOrphaned, true);
  assert.equal(quotedMissing.resolvedPath, 'C:\\Program Files\\Gone\\app.exe');

  const quotedUnc = rules.resolveRunCommandExecutable('"\\\\server\\share\\app.exe"', {
    env,
    fileExists,
  });
  assert.equal(quotedUnc.isOrphaned, false);
  assert.equal(quotedUnc.isLocalDrivePath, false);

  const unquotedUnc = rules.resolveRunCommandExecutable('\\\\server\\share\\app.exe --start', {
    env,
    fileExists,
  });
  assert.equal(unquotedUnc.isOrphaned, false);

  const expandedMissing = rules.resolveRunCommandExecutable(
    '%LOCALAPPDATA%\\MissingVendor\\gone.exe',
    { env, fileExists }
  );
  assert.equal(expandedMissing.isOrphaned, true);
  assert.equal(
    expandedMissing.resolvedPath,
    'C:\\Users\\Alex\\AppData\\Local\\MissingVendor\\gone.exe'
  );

  const unknownEnv = rules.resolveRunCommandExecutable('%NO_SUCH_VAR%\\app.exe', {
    env,
    fileExists,
  });
  assert.equal(unknownEnv.isOrphaned, false);

  const bareCommand = rules.resolveRunCommandExecutable('notepad.exe', { env, fileExists });
  assert.equal(bareCommand.isOrphaned, false);

  assert.equal(rules.resolveRunCommandExecutable('   ', { env, fileExists }).isOrphaned, false);
  assert.equal(rules.resolveRunCommandExecutable('', { env, fileExists }).resolvedPath, null);

  const switchArgs = rules.resolveRunCommandExecutable('C:\\Tools\\cleaner.exe /scan', {
    env,
    fileExists,
  });
  assert.equal(switchArgs.exists, true);
  assert.equal(switchArgs.isOrphaned, false);
  assert.equal(switchArgs.resolvedPath, 'C:\\Tools\\cleaner.exe');

  const missingSwitch = rules.resolveRunCommandExecutable('C:\\Tools\\missing.exe -quiet', {
    env,
    fileExists,
  });
  assert.equal(missingSwitch.isOrphaned, true);
  assert.equal(missingSwitch.resolvedPath, 'C:\\Tools\\missing.exe');

  // Windows accepts the first existing prefix, so a real file named C:\Program
  // masks a longer Program Files command. That must not be reported as orphaned.
  const shortPrefixWins = rules.resolveRunCommandExecutable(
    'C:\\Program Files\\Vendor\\app.exe',
    {
      env,
      fileExists: (candidate) => candidate === 'C:\\Program',
    }
  );
  assert.equal(shortPrefixWins.exists, true);
  assert.equal(shortPrefixWins.isOrphaned, false);
  assert.equal(shortPrefixWins.resolvedPath, 'C:\\Program');
});

test('path parsing: isPathInsideRoot rejects siblings, the root itself, and .. escapes', () => {
  const root = path.resolve('/tmp/corepulse-allowed');
  const inside = path.join(root, 'nested', 'file.tmp');
  const sibling = path.join(`${root}-evil`, 'file.tmp');
  const escaped = path.resolve(root, 'nested', '..', '..', 'corepulse-other', 'secret.txt');

  assert.equal(rules.isPathInsideRoot(inside, root), true);
  assert.equal(rules.isPathInsideRoot(path.join(root, 'file.tmp'), `${root}${path.sep}`), true);
  assert.equal(rules.isPathInsideRoot(sibling, root), false);
  assert.equal(rules.isPathInsideRoot(root, root), false);
  assert.equal(rules.isPathInsideRoot(escaped, root), false);
  assert.equal(rules.isPathInsideRoot('', root), false);
  assert.equal(rules.isPathInsideRoot(inside, ''), false);
  assert.equal(rules.isPathInsideRoot(path.join(root, 'sub2', 'a'), path.join(root, 'sub')), false);
});

test('schedule flags: daily, monthly, battery off, and XML escaping round-trip', () => {
  for (const [shortDay, xmlTag] of WEEKDAYS) {
    const weekly = rules.buildTaskSchedulerXml(
      {
        frequency: 'weekly',
        dayOfWeek: shortDay,
        time24: '08:15',
        pluggedInOnly: false,
      },
      'C:\\Program Files\\CorePulse\\app.exe'
    );
    assert.match(weekly, new RegExp(`<${xmlTag} />`));
    assert.match(weekly, /<DisallowStartIfOnBatteries>false<\/DisallowStartIfOnBatteries>/);
    assert.match(weekly, /<StopIfGoingOnBatteries>false<\/StopIfGoingOnBatteries>/);
    assert.match(weekly, /<StartBoundary>2026-01-01T08:15:00<\/StartBoundary>/);
    const parsed = rules.parseTaskSchedulerXml(weekly);
    assert.equal(parsed.frequency, 'weekly');
    assert.equal(parsed.dayOfWeek, shortDay);
    assert.equal(parsed.time24, '08:15');
    assert.equal(parsed.pluggedInOnly, false);
    assert.equal(parsed.enabled, true);
  }

  const daily = rules.buildTaskSchedulerXml(
    { frequency: 'daily', time24: '09:05', pluggedInOnly: true },
    'C:\\Program Files\\A & B\\app.exe'
  );
  assert.match(daily, /<ScheduleByDay>/);
  assert.match(daily, /<DaysInterval>1<\/DaysInterval>/);
  assert.match(daily, /<Command>C:\\Program Files\\A &amp; B\\app.exe<\/Command>/);
  assert.doesNotMatch(daily, /<Command>[^<]*&(?!amp;)/);
  const dailyParsed = rules.parseTaskSchedulerXml(daily);
  assert.equal(dailyParsed.frequency, 'daily');
  assert.equal(dailyParsed.time24, '09:05');
  assert.equal(dailyParsed.pluggedInOnly, true);

  const monthly = rules.buildTaskSchedulerXml(
    { frequency: 'monthly', dayOfMonth: 31, time24: '00:00', pluggedInOnly: true },
    'C:\\app.exe'
  );
  assert.match(monthly, /<Day>28<\/Day>/);
  assert.match(monthly, /<January \/>/);
  assert.match(monthly, /<December \/>/);
  const monthlyParsed = rules.parseTaskSchedulerXml(monthly);
  assert.deepEqual(monthlyParsed, {
    enabled: true,
    frequency: 'monthly',
    dayOfWeek: 'Wed',
    dayOfMonth: 28,
    time24: '00:00',
    pluggedInOnly: true,
  });

  const clamped = rules.buildTaskSchedulerXml(
    { frequency: 'monthly', dayOfMonth: 0, time24: 'bad', pluggedInOnly: false },
    'C:\\app<exe>.exe'
  );
  assert.match(clamped, /<Day>1<\/Day>/);
  assert.match(clamped, /<StartBoundary>2026-01-01T14:55:00<\/StartBoundary>/);
  assert.match(clamped, /<Command>C:\\app&lt;exe&gt;.exe<\/Command>/);

  const unknownDay = rules.buildTaskSchedulerXml(
    { frequency: 'nope', dayOfWeek: 'Nope', time24: '14:55', pluggedInOnly: true },
    'C:\\app.exe'
  );
  assert.match(unknownDay, /<Wednesday \/>/);
  assert.match(unknownDay, /<ScheduleByWeek>/);
});

test('schedule flags: parser defaults and failed transitions do not apply the request', () => {
  assert.equal(rules.parseTaskSchedulerXml(''), null);
  assert.equal(rules.parseTaskSchedulerXml('<NotATask />'), null);

  const disabled = rules.parseTaskSchedulerXml(`
    <Task>
      <Triggers>
        <CalendarTrigger>
          <StartBoundary>2026-01-01T01:02:00</StartBoundary>
          <Enabled>true</Enabled>
        </CalendarTrigger>
      </Triggers>
      <Settings>
        <Enabled>false</Enabled>
      </Settings>
    </Task>
  `);
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.frequency, 'weekly');
  assert.equal(disabled.dayOfWeek, 'Wed');
  assert.equal(disabled.time24, '01:02');
  assert.equal(disabled.pluggedInOnly, false);

  const prev = {
    enabled: true,
    frequency: 'daily',
    dayOfWeek: 'Mon',
    dayOfMonth: 4,
    time24: '07:00',
    pluggedInOnly: false,
  };
  const requested = { ...prev, enabled: false, pluggedInOnly: true };
  const missing = rules.applyScheduleTransition(prev, requested, null);
  assert.equal(missing.accepted, false);
  assert.equal(missing.error, 'Failed to update Windows Task Scheduler.');
  assert.deepEqual(missing.schedule, prev);
  assert.notEqual(missing.schedule, prev);
  assert.equal(prev.enabled, true);
  assert.equal(prev.pluggedInOnly, false);

  const ok = rules.applyScheduleTransition(prev, requested, { ok: true });
  assert.equal(ok.accepted, true);
  assert.equal(ok.schedule.enabled, false);
  assert.equal(ok.schedule.pluggedInOnly, true);
  assert.equal(prev.enabled, true);
});

test('repair, category, process, and CPU rules cover the remaining branches', () => {
  assert.deepEqual([...rules.UNSCANNED_MODULE_IDS], []);

  const mapped = Object.values(rules.MODULE_CATEGORY_MAP).flat();
  assert.equal(mapped.length, 7);
  for (const id of [
    'accumulated-junk',
    'usability-issues',
    'windows-settings',
    'system-errors',
    'registry-errors',
    'browser-bottlenecks',
    'defender-firewall',
  ]) {
    assert.ok(mapped.includes(id), id);
  }
  for (const removedPlaceholder of [
    'dns-routing',
    'network-adapter',
    'background-bandwidth',
    'startup-threats',
    'browser-hijackers',
    'security-policies',
  ]) {
    assert.equal(mapped.includes(removedPlaceholder), false, removedPlaceholder);
  }

  const allNotScanned = rules.evaluateCategorySummary([
    { id: 'mod-a', checkStatus: 'not-scanned', findings: [] },
    { id: 'mod-b', checkStatus: 'not-scanned', findings: [] },
    { id: 'mod-c', checkStatus: 'not-scanned', findings: [] },
  ]);
  assert.equal(allNotScanned.status, 'not-scanned');
  assert.equal(allNotScanned.isAllClear, false);
  assert.equal(allNotScanned.notScannedCount, 3);

  const attention = rules.evaluateCategorySummary([
    {
      id: 'accumulated-junk',
      checkStatus: 'scanned',
      findings: [{ resolved: false }, { resolved: true }],
    },
    { id: 'network-adapter', checkStatus: 'not-scanned', findings: [] },
  ]);
  assert.equal(attention.status, 'attention');
  assert.equal(attention.unresolvedFindings, 1);
  assert.equal(attention.isAllClear, false);

  const mixedUnavailable = rules.evaluateCategorySummary([
    { id: 'defender-firewall', checkStatus: 'unavailable', findings: [] },
    { id: 'startup-threats', checkStatus: 'not-scanned', findings: [] },
  ]);
  assert.equal(mixedUnavailable.status, 'unavailable');
  assert.equal(mixedUnavailable.isAllClear, false);
  assert.equal(mixedUnavailable.notScannedCount, 1);

  const partial = rules.evaluateCategorySummary([
    { id: 'defender-firewall', checkStatus: 'scanned', findings: [] },
    { id: 'startup-threats', checkStatus: 'not-scanned', findings: [] },
  ]);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.isAllClear, false);

  assert.equal(rules.evaluateCategorySummary([]).status, 'not-scanned');

  assert.deepEqual(rules.evaluateRepairOutcome('file-cleanup', { removedFiles: 0 }), {
    fixed: false,
    partial: false,
    reason: 'no-files-removed',
  });
  assert.deepEqual(
    rules.evaluateRepairOutcome('file-cleanup', { removedFiles: 2, skippedFiles: 1 }),
    {
      fixed: false,
      partial: true,
      reason: 'partially-cleaned',
    }
  );
  assert.deepEqual(
    rules.evaluateRepairOutcome('file-cleanup', { removedFiles: 1, skippedFiles: 0 }),
    {
      fixed: true,
      partial: false,
      reason: 'cleaned',
    }
  );

  assert.equal(
    rules.evaluateRepairOutcome('broken-shortcuts', {
      eligibleChecked: 2,
      removedCount: 0,
      noLongerBrokenCount: 2,
      failedDeletes: 0,
    }).fixed,
    true
  );
  assert.equal(
    rules.evaluateRepairOutcome('broken-shortcuts', {
      eligibleChecked: 1,
      removedCount: 0,
      noLongerBrokenCount: 0,
      failedDeletes: 0,
    }).reason,
    'nothing-removed'
  );
  assert.equal(
    rules.evaluateRepairOutcome('broken-shortcuts', {
      eligibleChecked: 0,
      removedCount: 0,
      noLongerBrokenCount: 0,
      failedDeletes: 0,
    }).reason,
    'no-verified-shortcuts'
  );
  assert.equal(
    rules.evaluateRepairOutcome('invalid-run-keys', { targetCount: 0, verifiedAbsentCount: 0 })
      .reason,
    'no-verified-keys'
  );
  assert.equal(
    rules.evaluateRepairOutcome('invalid-run-keys', { targetCount: 1, verifiedAbsentCount: 0 })
      .reason,
    'verification-incomplete'
  );
  assert.equal(rules.evaluateRepairOutcome('recycle-bin', { emptySucceeded: false }).reason, 'recycle-bin-failed');
  assert.deepEqual(rules.evaluateRepairOutcome('defender-update', { updated: false }), {
    fixed: false,
    partial: false,
    reason: 'update-failed',
  });
  assert.deepEqual(rules.evaluateRepairOutcome('defender-update', { updated: true }), {
    fixed: true,
    partial: false,
    reason: 'definitions-updated',
  });
  assert.deepEqual(rules.evaluateRepairOutcome('win-pending-reboot', {}), {
    fixed: false,
    partial: false,
    reason: 'manual-only',
  });

  assert.equal(rules.normalizeProcessName('  Explorer.EXE '), 'explorer');
  assert.equal(rules.normalizeProcessName(null), '');
  assert.equal(rules.isProtectedProcess('', 1200), true);
  assert.equal(rules.isProtectedProcess('TextInputHost.exe', 2200), true);
  assert.equal(rules.isProtectedProcess('svchost', 1.5), true);
  assert.equal(rules.isProtectedProcess('notepad', Number.NaN), true);
  assert.equal(rules.isProtectedProcess('RuntimeBroker', 9000), false);

  assert.equal(rules.computeSystemCpuPercent(null, []), null);
  assert.equal(rules.computeSystemCpuPercent([], [{ times: { user: 1, nice: 0, sys: 0, idle: 1, irq: 0 } }]), null);

  const negativeThenBusyA = [
    { times: { user: 10, nice: 0, sys: 0, idle: 90, irq: 0 } },
    { times: { user: 50, nice: 0, sys: 0, idle: 50, irq: 0 } },
  ];
  const negativeThenBusyB = [
    { times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } },
    { times: { user: 80, nice: 0, sys: 0, idle: 70, irq: 0 } },
  ];
  assert.equal(rules.computeSystemCpuPercent(negativeThenBusyA, negativeThenBusyB), 60);
  assert.equal(
    rules.computeSystemCpuPercent([{ times: null }], [{ times: { user: 1, nice: 0, sys: 0, idle: 1, irq: 0 } }]),
    null
  );

  assert.equal(rules.computeProcessCpuPercent(1, 0, 1, 4), null);
  assert.equal(rules.computeProcessCpuPercent(0, 1, 0.05, 4), null);
  assert.equal(rules.computeProcessCpuPercent(0, 10, 1, 1), 100);
  assert.equal(rules.computeProcessCpuPercent(0, 1, 1,0, 0), 100);
  assert.equal(rules.computeProcessCpuPercent(Number.NaN, 1, 1, 2), null);
});

test('StartupApproved bytes and navigation allowlist cover odd, even, and rejected URLs', () => {
  const enabled = rules.buildStartupApprovedBytes(true, 1700000000000);
  assert.equal(enabled.toString('hex'), '020000000000000000000000');
  assert.equal(rules.isStartupApprovedEnabled(enabled), true);

  const disabled = rules.buildStartupApprovedBytes(false, 1700000000000);
  assert.equal(disabled.toString('hex'), '0300000000006dc64717da01');
  assert.equal(rules.isStartupApprovedEnabled(disabled), false);
  assert.equal(rules.isStartupApprovedEnabled(null), true);
  assert.equal(rules.isStartupApprovedEnabled([]), true);
  assert.equal(rules.isStartupApprovedEnabled([0x02]), true);
  assert.equal(rules.isStartupApprovedEnabled([0x06]), true);
  assert.equal(rules.isStartupApprovedEnabled([0x03]), false);
  assert.equal(rules.isStartupApprovedEnabled([0x07]), false);
  assert.equal(rules.isStartupApprovedEnabled([Number.NaN]), true);

  const opts = {
    indexHtmlPath: '/app/dist/index.html',
    devServerUrl: 'http://127.0.0.1:3000',
  };
  assert.equal(rules.isAllowedNavigationUrl('', opts), false);
  assert.equal(rules.isAllowedNavigationUrl('not a url', opts), false);
  assert.equal(rules.isAllowedNavigationUrl('javascript:alert(1)', opts), false);
  assert.equal(rules.isAllowedNavigationUrl('file:///app/dist/index.html?x=1', opts), true);
  assert.equal(rules.isAllowedNavigationUrl('file:///app/dist/index.html/extra', opts), false);
  assert.equal(rules.isAllowedNavigationUrl('http://127.0.0.1:3000/any-path', opts), true);
  assert.equal(rules.isAllowedNavigationUrl('http://127.0.0.1:3001/', opts), false);
  assert.equal(
    rules.isAllowedNavigationUrl('file:///app/dist/index.html', { devServerUrl: '::::' }),
    false
  );

  const driveOpts = { indexHtmlPath: 'C:/App/dist/index.html' };
  assert.equal(
    rules.isAllowedNavigationUrl('file:///C:/App/dist/index.html#top', driveOpts),
    true
  );
  assert.equal(
    rules.isAllowedNavigationUrl('file:///c:/app/dist/index.html', driveOpts),
    true
  );
  assert.equal(
    rules.isAllowedNavigationUrl('file:///C:/App/dist/other.html', driveOpts),
    false
  );
});
