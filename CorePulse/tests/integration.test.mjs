import assert from 'node:assert/strict';
import test from 'node:test';
import Module, { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------------------
// Portable integration tests for Electron main-process services (.cjs).
// Uses real CommonJS module loading (no eval / monkey-patched globals /
// hardcoded machine paths) and mocks only run-command.cjs in Module._cache.
// ---------------------------------------------------------------------------

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const baseRequire = createRequire(import.meta.url);

const RUN_COMMAND_ABS = resolve(ROOT, 'electron/services/run-command.cjs');

/**
 * Temporarily run a callback with process.platform === 'win32' so Windows-gated
 * service methods can be unit-tested consistently on both Linux CI and Windows.
 */
async function withWin32Platform(fn) {
  const originalDescriptor = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', {
    value: 'win32',
    configurable: true,
    writable: true,
  });
  try {
    return await fn();
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(process, 'platform', originalDescriptor);
    }
  }
}

/**
 * Install a controllable mock for run-command.cjs in Node's require cache
 * and reload the target .cjs service cleanly so it picks up the mock.
 */
function loadServiceWithMock(serviceRel, overrides = {}) {
  const runCommand =
    overrides.runCommand || (async () => ({ ok: true, stdout: '', stderr: '', error: null }));
  const runPowerShell =
    overrides.runPowerShell || (async () => ({ ok: true, stdout: '', stderr: '', error: null }));

  Module._cache[RUN_COMMAND_ABS] = {
    id: RUN_COMMAND_ABS,
    filename: RUN_COMMAND_ABS,
    loaded: true,
    exports: {
      runCommand: async (file, args, t, env) => runCommand(file, args, t, env),
      runPowerShell: async (script, t, env) => runPowerShell(script, t, env),
      sleep: async () => {},
      IS_WIN: true,
    },
  };

  const serviceAbs = resolve(ROOT, serviceRel);
  delete Module._cache[serviceAbs];
  return baseRequire(serviceAbs);
}

// ---------------------------------------------------------------------------
// 1. Run-key repair access-denied (IPC: corepulse:apply-repair -> win-invalid-run-keys)
// ---------------------------------------------------------------------------

test('apply-repair: win-invalid-run-keys access denied is NOT fixed; reported in skippedIds', async () => {
  await withWin32Platform(async () => {
    const { createRepairService } = loadServiceWithMock('electron/services/repair-service.cjs', {
      runPowerShell: async (script) => {
        if (/Get-ItemProperty/.test(script)) {
          return {
            ok: true,
            stdout: JSON.stringify({
              exists: false,
              value: '',
              readOk: false,
              error: 'Access is denied.',
            }),
            stderr: '',
            error: null,
          };
        }
        return { ok: true, stdout: '{}', stderr: '', error: null };
      },
    });

    const { evaluateRepairOutcome } = baseRequire(resolve(ROOT, 'electron/coreRules.cjs'));
    const repairService = createRepairService();
    const snapshot = {
      invalidRunKeys: [{ name: 'BadApp', rawValue: 'C:\\Bad\\app.exe' }],
      pending: { userTempFiles: [], crashFiles: [], browserFiles: [] },
      brokenShortcuts: [],
      userTempRoot: 'C:\\Temp',
      crashRoots: [],
      browserRoots: [],
    };
    repairService.setScanService({ getSnapshot: () => snapshot, getLatestScanId: () => 9 });

    const res = await repairService.applyRepair(['win-invalid-run-keys'], 9);

    const outcome = evaluateRepairOutcome('invalid-run-keys', {
      targetCount: 1,
      verifiedAbsentCount: 0,
      readFailures: 1,
    });
    assert.equal(outcome.fixed, false);
    assert.equal(outcome.partial, true);
    assert.equal(outcome.reason, 'verification-incomplete');

    assert.equal(res.ok, true);
    assert.deepEqual(res.fixedIds, []);
    assert.deepEqual(res.skippedIds, ['win-invalid-run-keys']);
    assert.deepEqual(res.removedRunKeys, []);
  });
});

// ---------------------------------------------------------------------------
// 2. Baseline capture REG_DWORD 0x2 preserved as value 2 (not normalized to 1)
// ---------------------------------------------------------------------------

test('inspectProfileSystemState preserves REG_DWORD 0x2 as value 2', async () => {
  await withWin32Platform(async () => {
    const { createProfileService } = loadServiceWithMock('electron/services/profile-service.cjs', {
      runCommand: async (file, args) => {
        if (file === 'reg.exe' && args.includes('AutoGameModeEnabled')) {
          return {
            ok: true,
            stdout:
              'HKEY_CURRENT_USER\\Software\\Microsoft\\GameBar\r\n    AutoGameModeEnabled    REG_DWORD    0x2',
            stderr: '',
            error: null,
          };
        }
        if (file === 'reg.exe' && args.includes('EnableTransparency')) {
          return { ok: true, stdout: '', stderr: '', error: null };
        }
        if (file === 'powercfg.exe' && args.includes('/getactivescheme')) {
          return {
            ok: true,
            stdout:
              'Existing Schemes (*):\n                  Balanced   (381b4222-f694-41f0-9685-ff5bb260df2e)',
            stderr: '',
            error: null,
          };
        }
        if (file === 'powercfg.exe' && args.includes('VIDEOIDLE')) {
          return {
            ok: true,
            stdout:
              'Current AC Power Setting Index: 0x00000384\nCurrent DC Power Setting Index: 0x0000012c',
            stderr: '',
            error: null,
          };
        }
        if (file === 'powercfg.exe' && args.includes('STANDBYIDLE')) {
          return {
            ok: true,
            stdout:
              'Current AC Power Setting Index: 0x00000384\nCurrent DC Power Setting Index: 0x0000012c',
            stderr: '',
            error: null,
          };
        }
        return { ok: false, stdout: '', stderr: 'not mocked', error: 'ENOENT' };
      },
    });

    const profileService = createProfileService();
    const state = await profileService.inspectProfileSystemState();

    assert.equal(state.ok, true);
    assert.equal(state.gameMode.exists, true);
    assert.equal(state.gameMode.value, 2);
  });
});

// ---------------------------------------------------------------------------
// 3. DNS-only profile apply: no activeProfileId set, no baseline persisted
//    (Also verifies null loadProfileTrayState() and real this.inspectProfileSystemState())
// ---------------------------------------------------------------------------

test('apply-optimization-profile: DNS-only does not set activeProfileId or persist baseline', async () => {
  await withWin32Platform(async () => {
    const { createProfileService } = loadServiceWithMock('electron/services/profile-service.cjs', {
      runCommand: async (file, args) => {
        if (file === 'ipconfig.exe' && args.includes('/flushdns')) {
          return {
            ok: true,
            stdout: 'Windows IP Configuration\nSuccessfully flushed the DNS Resolver Cache.',
            stderr: '',
            error: null,
          };
        }
        if (file === 'powercfg.exe' && args.includes('/getactivescheme')) {
          return {
            ok: true,
            stdout: 'Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)',
            stderr: '',
            error: null,
          };
        }
        if (file === 'powercfg.exe' && (args.includes('VIDEOIDLE') || args.includes('STANDBYIDLE'))) {
          return {
            ok: true,
            stdout:
              'Current AC Power Setting Index: 0x00000384\nCurrent DC Power Setting Index: 0x0000012c',
            stderr: '',
            error: null,
          };
        }
        if (file === 'reg.exe') {
          return {
            ok: false,
            stdout: '',
            stderr: 'ERROR: The system was unable to find the specified registry key or value.',
            error: 'exit 1',
          };
        }
        return { ok: false, stdout: '', stderr: 'not mocked', error: 'ENOENT' };
      },
    });

    const profileService = createProfileService();

    let savedState = null;
    const deps = {
      loadProfileTrayState: () => null, // Exercises first-run null safety too
      saveProfileTrayState: (nextState) => {
        savedState = nextState;
        return { ok: true };
      },
      notifyRenderer: () => {},
      showTrayNotification: () => {},
      rebuildTrayMenu: () => {},
    };

    const res = await profileService.applyOptimizationProfile(
      'gaming',
      {
        powerPlan: { enabled: false },
        displaySleep: { enabled: false },
        gameMode: { enabled: false },
        transparency: { enabled: false },
        flushDns: { enabled: true },
      },
      'ui',
      deps
    );

    assert.equal(res.activeProfileId, null);
    assert.equal(res.baseline, null);
    assert.equal(savedState.activeProfileId, null);
    assert.equal(savedState.baseline, null);

    const dnsStep = res.steps.find((s) => s.lever === 'flushDns');
    assert.ok(dnsStep, 'flushDns step present');
    assert.equal(dnsStep.status, 'applied');
    assert.equal(dnsStep.reversible, false);
  });
});

// ---------------------------------------------------------------------------
// 4. get-schedule query failure: ok:false with error, not a clean exists:false
// ---------------------------------------------------------------------------

test('get-schedule: schtasks /Query failure returns ok:false with an error', async () => {
  await withWin32Platform(async () => {
    const { createScheduleService } = loadServiceWithMock('electron/services/schedule-service.cjs', {
      runCommand: async (file, args) => {
        if (file === 'schtasks.exe' && args.includes('/Query')) {
          return {
            ok: false,
            stdout: '',
            stderr: 'ERROR: The system cannot find the file specified.',
            error: 'ENOENT',
          };
        }
        return { ok: true, stdout: '', stderr: '', error: null };
      },
    });

    const scheduleService = createScheduleService();
    const res = await scheduleService.getSchedule();

    assert.equal(res.ok, false);
    assert.ok(res.error);
    assert.equal(res.exists, false);
    assert.equal(res.schedule, null);
  });
});

// ---------------------------------------------------------------------------
// 5. Undo / roll-back: restoreRunKey failure -> not marked undone (ok:false)
// ---------------------------------------------------------------------------

test('restore-run-key: PowerShell failure returns ok:false', async () => {
  const { createStartupService } = loadServiceWithMock('electron/services/startup-service.cjs', {
    runPowerShell: async () => ({
      ok: true,
      stdout: 'ERR:Access is denied.',
      stderr: '',
      error: null,
    }),
  });

  const startupService = createStartupService();
  const res = await startupService.restoreRunKey('BadApp', 'C:\\Bad\\app.exe');

  assert.equal(res.ok, false);
  assert.deepEqual(Object.keys(res), ['ok']);
});
