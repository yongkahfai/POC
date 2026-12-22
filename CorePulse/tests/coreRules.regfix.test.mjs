import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rules = require('../electron/coreRules.cjs');

const {
  parseRegDwordOutput,
  parsePowercfgTimeoutOutput,
  planBaselineRestoreSteps,
  evaluateRepairOutcome,
} = rules;

test('RegFix: parseRegDwordOutput preserves full DWORD value (0x2 -> 2, not 1)', () => {
  const out = 'HKEY_CURRENT_USER\\Software\\Microsoft\\GameBar\r\n    AutoGameModeEnabled    REG_DWORD    0x2';
  const res = parseRegDwordOutput(out, 'AutoGameModeEnabled');
  assert.equal(res.exists, true);
  assert.equal(res.value, 2);
});

test('RegFix: parseRegDwordOutput preserves zero value (0x0 -> 0)', () => {
  const out = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\r\n    EnableTransparency    REG_DWORD    0x0';
  const res = parseRegDwordOutput(out, 'EnableTransparency');
  assert.equal(res.exists, true);
  assert.equal(res.value, 0);
});

test('RegFix: parseRegDwordOutput treats access denied as unknown, not absent', () => {
  const out = 'ERROR: Access is denied.';
  assert.deepEqual(parseRegDwordOutput(out, 'AutoGameModeEnabled'), {
    exists: null,
    value: null,
    error: 'registry access denied',
  });
});

test('RegFix: parseRegDwordOutput treats non-DWORD value as unknown', () => {
  const out = 'HKEY_CURRENT_USER\\Software\\Microsoft\\GameBar\r\n    AutoGameModeEnabled    REG_SZ    foo';
  const res = parseRegDwordOutput(out, 'AutoGameModeEnabled');
  assert.equal(res.exists, null);
  assert.equal(res.value, null);
  assert.equal(res.error, 'registry value is not a DWORD or could not be parsed');
});

test('RegFix: parseRegDwordOutput treats unable-to-find as confirmed absent', () => {
  const out = 'ERROR: The system was unable to find the specified registry key or value.';
  assert.deepEqual(parseRegDwordOutput(out, 'AutoGameModeEnabled'), {
    exists: false,
    value: null,
  });
});

test('RegFix: parsePowercfgTimeoutOutput converts seconds to minutes (450s -> 8m, 900s -> 15m)', () => {
  const out = `
Power Setting GUID: 3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e (Turn off display after)
  Current AC Power Setting Index: 0x000001c2
  Current DC Power Setting Index: 0x00000384
`;
  assert.deepEqual(parsePowercfgTimeoutOutput(out), { acMin: 8, dcMin: 15 });
});

test('RegFix: planBaselineRestoreSteps skips unknown/unreadable reg values', () => {
  const ops = planBaselineRestoreSteps({
    powerSchemeGuid: '381b4222-f694-41f0-9685-ff5bb260df2e',
    powerSchemeName: 'Balanced',
    timeouts: {
      monitorAcMin: 15,
      standbyAcMin: null,
      monitorDcMin: 5,
      standbyDcMin: null,
    },
    gameMode: { exists: null, value: null },
    transparency: { exists: false, value: null },
  });
  const kinds = ops.map((o) => `${o.kind}:${o.lever}`);
  // Power GUID first, then only measured timeouts (2 of 4), transparency deleted; gameMode skipped (unknown)
  assert.equal(kinds[0], 'power-guid:powerPlan');
  assert.ok(kinds.includes('power-timeout:displaySleep'));
  assert.equal(kinds.filter((k) => k.startsWith('power-timeout')).length, 2);
  assert.ok(kinds.includes('reg-dword-delete:transparency'));
  assert.ok(!kinds.includes('reg-dword-set:gameMode'));
  assert.ok(!kinds.includes('reg-dword-delete:gameMode'));
});

test('RegFix: evaluateRepairOutcome invalid-run-keys is not fixed when reads fail', () => {
  const result = evaluateRepairOutcome('invalid-run-keys', {
    targetCount: 2,
    verifiedAbsentCount: 1,
    readFailures: 1,
  });
  assert.equal(result.fixed, false);
  assert.equal(result.partial, true);
  assert.equal(result.reason, 'verification-incomplete');
});

test('RegFix: evaluateRepairOutcome invalid-run-keys fixed when all confirmed absent and no read failures', () => {
  const result = evaluateRepairOutcome('invalid-run-keys', {
    targetCount: 2,
    verifiedAbsentCount: 2,
    readFailures: 0,
  });
  assert.equal(result.fixed, true);
  assert.equal(result.partial, false);
  assert.equal(result.reason, 'keys-removed-and-verified');
});

test('RegFix: evaluateRepairOutcome invalid-run-keys not fixed with zero targets', () => {
  const result = evaluateRepairOutcome('invalid-run-keys', {
    targetCount: 0,
    verifiedAbsentCount: 0,
    readFailures: 0,
  });
  assert.equal(result.fixed, false);
  assert.equal(result.reason, 'no-verified-keys');
});
