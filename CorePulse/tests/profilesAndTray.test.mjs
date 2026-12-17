import test from 'node:test';
import assert from 'node:assert/strict';
import coreRules from '../electron/coreRules.cjs';

const {
  PROFILE_IDS,
  DEFAULT_PROFILE_LEVERS,
  POWER_PLAN_GUIDS,
  isValidProfileId,
  isValidPowerGuid,
  clampTimeoutMinutes,
  sanitizeProfileLevers,
  parsePowercfgActiveScheme,
  parsePowercfgTimeoutOutput,
  parseRegDwordOutput,
  evaluateProfileApplyOutcome,
  planBaselineRestoreSteps,
  shouldHideWindowOnClose,
  buildTrayTooltip,
} = coreRules;

test('All 6 activity profiles exist with valid default optimization levers', () => {
  assert.deepEqual(PROFILE_IDS, ['work', 'gaming', 'movie', 'design', 'coding', 'battery']);
  for (const id of PROFILE_IDS) {
    assert.equal(isValidProfileId(id), true);
    const levers = DEFAULT_PROFILE_LEVERS[id];
    assert.ok(levers);
    assert.ok(POWER_PLAN_GUIDS[levers.powerPlan.target]);
    assert.equal(typeof levers.displaySleep.monitorAcMin, 'number');
    assert.equal(typeof levers.gameMode.value, 'boolean');
    assert.equal(typeof levers.transparency.value, 'boolean');
    assert.equal(typeof levers.flushDns.enabled, 'boolean');
  }
  assert.equal(isValidProfileId('unknown'), false);
  // Movie defaults to Never/Never (0m) for display and sleep
  assert.equal(DEFAULT_PROFILE_LEVERS.movie.displaySleep.monitorAcMin, 0);
  assert.equal(DEFAULT_PROFILE_LEVERS.movie.displaySleep.standbyAcMin, 0);
  assert.equal(DEFAULT_PROFILE_LEVERS.movie.displaySleep.monitorDcMin, 0);
  assert.equal(DEFAULT_PROFILE_LEVERS.movie.displaySleep.standbyDcMin, 0);
  // Gaming enables Game Mode, disables transparency, flushes DNS
  assert.equal(DEFAULT_PROFILE_LEVERS.gaming.gameMode.value, true);
  assert.equal(DEFAULT_PROFILE_LEVERS.gaming.transparency.value, false);
  assert.equal(DEFAULT_PROFILE_LEVERS.gaming.flushDns.enabled, true);
});

test('sanitizeProfileLevers strictly clamps timeouts and rejects invalid power targets', () => {
  const sanitized = sanitizeProfileLevers('gaming', {
    powerPlan: { enabled: true, target: 'invalid-injection;whoami' },
    displaySleep: {
      enabled: true,
      monitorAcMin: -25,
      standbyAcMin: 9999,
      monitorDcMin: 'not-a-number',
      standbyDcMin: 14.6,
    },
    gameMode: { enabled: false, value: false },
    transparency: { enabled: true, value: true },
    flushDns: { enabled: false },
  });

  // Invalid power target falls back to preset default (high-performance)
  assert.equal(sanitized.powerPlan.target, 'high-performance');
  assert.equal(sanitized.displaySleep.monitorAcMin, 0);
  assert.equal(sanitized.displaySleep.standbyAcMin, 480);
  assert.equal(sanitized.displaySleep.monitorDcMin, DEFAULT_PROFILE_LEVERS.gaming.displaySleep.monitorDcMin);
  assert.equal(sanitized.displaySleep.standbyDcMin, 15);
  assert.equal(sanitized.gameMode.enabled, false);
  assert.equal(sanitized.transparency.value, true);
  assert.equal(sanitized.flushDns.enabled, false);
  assert.equal(clampTimeoutMinutes(Number.NaN, 10), 10);
});

test('parsePowercfgActiveScheme parses standard and OEM GUIDs accurately', () => {
  const std = parsePowercfgActiveScheme(
    'Power Scheme GUID: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c  (High performance)'
  );
  assert.equal(std.guid, '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c');
  assert.equal(std.name, 'High performance');
  assert.equal(std.target, 'high-performance');

  const oem = parsePowercfgActiveScheme(
    'Power Scheme GUID: 11223344-5566-7788-99aa-bbccddeeff00  (ASUS Performance Mode)'
  );
  assert.equal(oem.guid, '11223344-5566-7788-99aa-bbccddeeff00');
  assert.equal(oem.name, 'ASUS Performance Mode');
  assert.equal(oem.target, 'custom');

  const invalid = parsePowercfgActiveScheme('Access denied.');
  assert.equal(invalid.guid, null);
  assert.equal(isValidPowerGuid('11223344-5566-7788-99aa-bbccddeeff00'), true);
  assert.equal(isValidPowerGuid('not-a-guid & calc'), false);
});

test('parsePowercfgTimeoutOutput parses English and non-English hex seconds into minutes', () => {
  const english = `
    Power Setting GUID: 3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e  (Turn off display after)
      Minimum Possible Setting: 0x00000000
      Maximum Possible Setting: 0xffffffff
      Possible Settings increment: 0x00000001
      Possible Settings units: Seconds
    Current AC Power Setting Index: 0x00000384
    Current DC Power Setting Index: 0x0000012c
  `;
  assert.deepEqual(parsePowercfgTimeoutOutput(english), { acMin: 15, dcMin: 5 });

  const neverZero = `
    Current AC Power Setting Index: 0x00000000
    Current DC Power Setting Index: 0x00000708
  `;
  assert.deepEqual(parsePowercfgTimeoutOutput(neverZero), { acMin: 0, dcMin: 30 });

  const localized = `
    Index actuel sur secteur: 0x00000258
    Index actuel sur batterie: 0x000000b4
  `;
  assert.deepEqual(parsePowercfgTimeoutOutput(localized), { acMin: 10, dcMin: 3 });
});

test('parseRegDwordOutput preserves lossless exists/value semantics', () => {
  const enabledOut = `
HKEY_CURRENT_USER\\Software\\Microsoft\\GameBar
    AutoGameModeEnabled    REG_DWORD    0x1
`;
  assert.deepEqual(parseRegDwordOutput(enabledOut, 'AutoGameModeEnabled'), {
    exists: true,
    value: 1,
  });

  const disabledOut = `
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize
    EnableTransparency    REG_DWORD    0x0
`;
  assert.deepEqual(parseRegDwordOutput(disabledOut, 'EnableTransparency'), {
    exists: true,
    value: 0,
  });

  const missingOut = 'ERROR: The system was unable to find the specified registry key or value.';
  assert.deepEqual(parseRegDwordOutput(missingOut, 'AutoGameModeEnabled'), {
    exists: false,
    value: null,
  });
});

test('evaluateProfileApplyOutcome enforces strict partial vs applied vs failed honesty', () => {
  const full = evaluateProfileApplyOutcome([
    { lever: 'powerPlan', status: 'applied' },
    { lever: 'gameMode', status: 'applied' },
  ]);
  assert.equal(full.ok, true);
  assert.equal(full.status, 'applied');

  const partial = evaluateProfileApplyOutcome([
    { lever: 'powerPlan', status: 'failed' },
    { lever: 'gameMode', status: 'applied' },
    { lever: 'flushDns', status: 'skipped' },
  ]);
  assert.equal(partial.ok, false);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.appliedCount, 1);
  assert.equal(partial.failedCount, 1);
  assert.equal(partial.skippedCount, 1);

  const failed = evaluateProfileApplyOutcome([
    { lever: 'powerPlan', status: 'failed' },
  ]);
  assert.equal(failed.ok, false);
  assert.equal(failed.status, 'failed');

  const noop = evaluateProfileApplyOutcome([]);
  assert.equal(noop.ok, false);
  assert.equal(noop.status, 'noop');
});

test('planBaselineRestoreSteps restores OEM GUID first, skips null timeouts, and deletes absent reg keys', () => {
  const ops = planBaselineRestoreSteps({
    powerSchemeGuid: '11223344-5566-7788-99aa-bbccddeeff00',
    powerSchemeName: 'OEM Silent Plan',
    timeouts: {
      monitorAcMin: 10,
      standbyAcMin: 30,
      monitorDcMin: null,
      standbyDcMin: 15,
    },
    gameMode: { exists: false, value: null },
    transparency: { exists: true, value: 1 },
  });

  // 1) Power scheme GUID MUST come first
  assert.equal(ops[0].kind, 'power-guid');
  assert.equal(ops[0].guid, '11223344-5566-7788-99aa-bbccddeeff00');

  // 2) Only measured (non-null) timeouts included
  const timeoutOps = ops.filter((o) => o.kind === 'power-timeout');
  assert.equal(timeoutOps.length, 3);
  assert.deepEqual(
    timeoutOps.map((o) => [o.setting, o.minutes]),
    [
      ['monitor-timeout-ac', 10],
      ['standby-timeout-ac', 30],
      ['standby-timeout-dc', 15],
    ]
  );

  // 3) Absent GameMode value is scheduled for deletion; existing Transparency value is restored to 1
  const gameOp = ops.find((o) => o.lever === 'gameMode');
  assert.equal(gameOp.kind, 'reg-dword-delete');
  const transpOp = ops.find((o) => o.lever === 'transparency');
  assert.equal(transpOp.kind, 'reg-dword-set');
  assert.equal(transpOp.value, 1);
});

test('System tray helpers handle close-to-tray and tooltip transitions cleanly', () => {
  assert.equal(shouldHideWindowOnClose(true, false), true);
  assert.equal(shouldHideWindowOnClose(false, false), false);
  assert.equal(shouldHideWindowOnClose(true, true), false);

  assert.equal(buildTrayTooltip({ busyProfileId: 'gaming' }), 'CorePulse · Applying Gaming Boost...');
  assert.equal(buildTrayTooltip({ restoringBaseline: true }), 'CorePulse · Restoring Original Baseline...');
  assert.equal(buildTrayTooltip({ activeProfileId: 'coding' }), 'CorePulse · Active: Deep Coding');
  assert.equal(buildTrayTooltip({ activePowerName: 'Balanced' }), 'CorePulse · Balanced');
  assert.equal(buildTrayTooltip({}), 'CorePulse Smart Performance');
});
