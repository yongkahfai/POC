import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  applyRepairSchema,
  setScheduleSchema,
  endProcessSchema,
  toggleStartupAppSchema,
  applyOptimizationProfileSchema,
  cleanDiskTargetSchema,
  trashFileSchema,
} = require('../electron/services/validation/schemas.cjs');

/**
 * Mirrors the validation helper used in electron/main.cjs so the tests
 * exercise the exact { ok, error, details } rejection shape.
 */
function validatePayload(schema, payload) {
  const result = schema.safeParse(payload);
  if (!result.success) {
    return {
      ok: false,
      error: 'invalid-payload',
      details: result.error.issues.map((issue) => ({
        path: issue.path.length > 0 ? issue.path.join('.') : '(root)',
        message: issue.message,
      })),
    };
  }
  return { ok: true, data: result.data };
}

// ---------------------------------------------------------------------------
// applyRepairSchema — { findingIds: string[], scanId?: number }
// ---------------------------------------------------------------------------

test('applyRepairSchema accepts valid payloads', () => {
  const minimal = validatePayload(applyRepairSchema, { findingIds: ['win-user-temp'] });
  assert.equal(minimal.ok, true);
  assert.equal(minimal.data.findingIds.length, 1);

  const withScanId = validatePayload(applyRepairSchema, {
    findingIds: ['win-user-temp', 'win-recycle-bin'],
    scanId: 7,
  });
  assert.equal(withScanId.ok, true);
  assert.equal(withScanId.data.scanId, 7);

  const withNullScanId = validatePayload(applyRepairSchema, {
    findingIds: ['win-user-temp'],
    scanId: null,
  });
  assert.equal(withNullScanId.ok, true);
  assert.equal(withNullScanId.data.scanId, null);

  const emptyList = validatePayload(applyRepairSchema, { findingIds: [] });
  assert.equal(emptyList.ok, true);
});

test('applyRepairSchema rejects invalid payloads', () => {
  const missingField = validatePayload(applyRepairSchema, {});
  assert.equal(missingField.ok, false);
  assert.equal(missingField.error, 'invalid-payload');
  assert.ok(Array.isArray(missingField.details) && missingField.details.length > 0);

  const notAnArray = validatePayload(applyRepairSchema, { findingIds: 'win-user-temp' });
  assert.equal(notAnArray.ok, false);

  const nonStringItem = validatePayload(applyRepairSchema, {
    findingIds: ['win-user-temp', 123],
  });
  assert.equal(nonStringItem.ok, false);

  const scanIdNotNumber = validatePayload(applyRepairSchema, {
    findingIds: ['win-user-temp'],
    scanId: 'not-a-number',
  });
  assert.equal(scanIdNotNumber.ok, false);

  // Bare arrays (legacy shape) fail the object schema itself; main.cjs normalizes them first.
  assert.equal(validatePayload(applyRepairSchema, ['win-user-temp']).ok, false);
  assert.equal(validatePayload(applyRepairSchema, null).ok, false);
  assert.equal(validatePayload(applyRepairSchema, undefined).ok, false);
});

// ---------------------------------------------------------------------------
// setScheduleSchema — { enabled, frequency, dayOfWeek?, dayOfMonth?, time24?, pluggedInOnly? }
// ---------------------------------------------------------------------------

test('setScheduleSchema accepts valid schedules', () => {
  const daily = validatePayload(setScheduleSchema, {
    enabled: true,
    frequency: 'daily',
    time24: '02:00',
    pluggedInOnly: true,
  });
  assert.equal(daily.ok, true);

  const weekly = validatePayload(setScheduleSchema, {
    enabled: true,
    frequency: 'weekly',
    dayOfWeek: 'Monday',
    time24: '03:30',
  });
  assert.equal(weekly.ok, true);

  const monthly = validatePayload(setScheduleSchema, {
    enabled: true,
    frequency: 'monthly',
    dayOfMonth: 15,
    time24: '23:59',
  });
  assert.equal(monthly.ok, true);

  const disabled = validatePayload(setScheduleSchema, { enabled: false, frequency: 'daily' });
  assert.equal(disabled.ok, true);
});

test('setScheduleSchema rejects invalid payloads', () => {
  assert.equal(validatePayload(setScheduleSchema, {}).ok, false);
  assert.equal(validatePayload(setScheduleSchema, { enabled: true }).ok, false); // missing frequency

  const wrongType = validatePayload(setScheduleSchema, {
    enabled: 'yes',
    frequency: 'daily',
  });
  assert.equal(wrongType.ok, false);

  const badEnum = validatePayload(setScheduleSchema, {
    enabled: true,
    frequency: 'yearly',
  });
  assert.equal(badEnum.ok, false);
  assert.ok(badEnum.details.some((d) => d.path === 'frequency'));

  const dayOfMonthZero = validatePayload(setScheduleSchema, {
    enabled: true,
    frequency: 'daily',
    dayOfMonth: 0,
  });
  assert.equal(dayOfMonthZero.ok, false);

  const dayOfMonthOverflow = validatePayload(setScheduleSchema, {
    enabled: true,
    frequency: 'daily',
    dayOfMonth: 32,
  });
  assert.equal(dayOfMonthOverflow.ok, false);

  assert.equal(validatePayload(setScheduleSchema, null).ok, false);
});

// ---------------------------------------------------------------------------
// endProcessSchema — { pid: number, name: string }
// ---------------------------------------------------------------------------

test('endProcessSchema accepts valid payloads', () => {
  const ok = validatePayload(endProcessSchema, { pid: 1234, name: 'notepad.exe' });
  assert.equal(ok.ok, true);
  assert.equal(ok.data.pid, 1234);
  assert.equal(ok.data.name, 'notepad.exe');

  const withForce = validatePayload(endProcessSchema, { pid: 1234, name: 'notepad.exe', force: true });
  assert.equal(withForce.ok, true);
  assert.equal(withForce.data.force, true);
});

test('endProcessSchema rejects invalid payloads', () => {
  assert.equal(validatePayload(endProcessSchema, {}).ok, false);

  const pidString = validatePayload(endProcessSchema, { pid: '1234', name: 'notepad.exe' });
  assert.equal(pidString.ok, false);
  assert.ok(pidString.details.some((d) => d.path === 'pid'));

  const pidFloat = validatePayload(endProcessSchema, { pid: 1.5, name: 'x' });
  assert.equal(pidFloat.ok, false);

  const pidZero = validatePayload(endProcessSchema, { pid: 0, name: 'x' });
  assert.equal(pidZero.ok, false);

  const pidNegative = validatePayload(endProcessSchema, { pid: -1, name: 'x' });
  assert.equal(pidNegative.ok, false);

  const emptyName = validatePayload(endProcessSchema, { pid: 1234, name: '' });
  assert.equal(emptyName.ok, false);
  assert.ok(emptyName.details.some((d) => d.path === 'name'));

  const missingName = validatePayload(endProcessSchema, { pid: 1234 });
  assert.equal(missingName.ok, false);

  const badForce = validatePayload(endProcessSchema, { pid: 1234, name: 'notepad.exe', force: 'yes' });
  assert.equal(badForce.ok, false);

  assert.equal(validatePayload(endProcessSchema, null).ok, false);
});

// ---------------------------------------------------------------------------
// toggleStartupAppSchema — { name: string, enable: boolean }
// ---------------------------------------------------------------------------

test('toggleStartupAppSchema accepts valid payloads', () => {
  const enabled = validatePayload(toggleStartupAppSchema, { name: 'Discord', enable: true });
  assert.equal(enabled.ok, true);

  const disabled = validatePayload(toggleStartupAppSchema, { name: 'Discord', enable: false });
  assert.equal(disabled.ok, true);
});

test('toggleStartupAppSchema rejects invalid payloads', () => {
  assert.equal(validatePayload(toggleStartupAppSchema, {}).ok, false);

  const emptyName = validatePayload(toggleStartupAppSchema, { name: '', enable: true });
  assert.equal(emptyName.ok, false);

  const wrongEnableType = validatePayload(toggleStartupAppSchema, {
    name: 'Discord',
    enable: 'yes',
  });
  assert.equal(wrongEnableType.ok, false);

  const missingName = validatePayload(toggleStartupAppSchema, { enable: true });
  assert.equal(missingName.ok, false);

  assert.equal(validatePayload(toggleStartupAppSchema, null).ok, false);
});

// ---------------------------------------------------------------------------
// applyOptimizationProfileSchema — { profileId: string, levers?: object }
// ---------------------------------------------------------------------------

test('applyOptimizationProfileSchema accepts valid payloads', () => {
  const withLevers = validatePayload(applyOptimizationProfileSchema, {
    profileId: 'gaming-boost',
    levers: { powerScheme: 'ultimate', brightness: 80 },
  });
  assert.equal(withLevers.ok, true);
  assert.equal(withLevers.data.profileId, 'gaming-boost');

  const withoutLevers = validatePayload(applyOptimizationProfileSchema, {
    profileId: 'balanced',
  });
  assert.equal(withoutLevers.ok, true);
  assert.equal(withoutLevers.data.levers, undefined);
});

test('applyOptimizationProfileSchema rejects invalid payloads', () => {
  assert.equal(validatePayload(applyOptimizationProfileSchema, {}).ok, false);

  const profileIdNumber = validatePayload(applyOptimizationProfileSchema, {
    profileId: 123,
  });
  assert.equal(profileIdNumber.ok, false);

  const emptyProfileId = validatePayload(applyOptimizationProfileSchema, {
    profileId: '',
  });
  assert.equal(emptyProfileId.ok, false);

  const leversNotObject = validatePayload(applyOptimizationProfileSchema, {
    profileId: 'x',
    levers: 'not-object',
  });
  assert.equal(leversNotObject.ok, false);

  assert.equal(validatePayload(applyOptimizationProfileSchema, null).ok, false);
});

// ---------------------------------------------------------------------------
// cleanDiskTargetSchema — { targetId: string }
// ---------------------------------------------------------------------------

test('cleanDiskTargetSchema accepts valid payloads', () => {
  for (const targetId of ['f-temp-win', 'f-temp-shader', 'f-temp-recycle', 'all']) {
    const ok = validatePayload(cleanDiskTargetSchema, { targetId });
    assert.equal(ok.ok, true);
    assert.equal(ok.data.targetId, targetId);
  }
});

test('cleanDiskTargetSchema rejects invalid payloads', () => {
  assert.equal(validatePayload(cleanDiskTargetSchema, {}).ok, false);
  assert.equal(validatePayload(cleanDiskTargetSchema, { targetId: '' }).ok, false);
  assert.equal(validatePayload(cleanDiskTargetSchema, { targetId: 42 }).ok, false);
  assert.equal(validatePayload(cleanDiskTargetSchema, null).ok, false);
});

// ---------------------------------------------------------------------------
// trashFileSchema — { filePath: string }
// ---------------------------------------------------------------------------

test('trashFileSchema accepts valid payloads', () => {
  const ok = validatePayload(trashFileSchema, {
    filePath: 'C:\\Users\\Public\\Downloads\\setup.exe',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.data.filePath, 'C:\\Users\\Public\\Downloads\\setup.exe');
});

test('trashFileSchema rejects invalid payloads', () => {
  assert.equal(validatePayload(trashFileSchema, {}).ok, false);
  assert.equal(validatePayload(trashFileSchema, { filePath: '' }).ok, false);
  assert.equal(validatePayload(trashFileSchema, { filePath: 123 }).ok, false);
  assert.equal(validatePayload(trashFileSchema, null).ok, false);
});

// ---------------------------------------------------------------------------
// Rejection error shape
// ---------------------------------------------------------------------------

test('invalid-payload error shape is consistent across schemas', () => {
  const res = validatePayload(setScheduleSchema, { enabled: true, frequency: 'nope' });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'invalid-payload');
  assert.ok(Array.isArray(res.details) && res.details.length >= 1);
  for (const detail of res.details) {
    assert.ok(typeof detail.path === 'string' && detail.path.length > 0);
    assert.ok(typeof detail.message === 'string' && detail.message.length > 0);
  }
});
