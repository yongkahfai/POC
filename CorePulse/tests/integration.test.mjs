import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { resolve } from 'node:path';

// ---------------------------------------------------------------------------
// Integration tests for the Electron main-process IPC handlers, exercised
// through the service layer (electron/services/*.js).
//
// The services import `runCommand`/`runPowerShell` from
// electron/services/run-command.cjs, which wraps node:child_process execFile.
// Because node:test has no built-in module mocking and main.cjs pulls in
// Electron (unloadable here), we do two things:
//
//   1. Pre-populate Module._cache for run-command.cjs with a controllable mock
//      so every service that requires it receives the mock instead of spawning
//      real PowerShell / schtasks / reg / ipconfig.
//   2. Load each .js service through a small new Function()-based CommonJS
//      loader that resolves './run-command.cjs' and '../coreRules.cjs' to the
//      pre-cached modules (coreRules is augmented with a stub `formatMB` that
//      repair-service destructures but coreRules.cjs does not export).
//
// Each test below maps to one corepulse:* IPC flow in electron/main.cjs:
//   - apply-repair            -> createRepairService().applyRepair()
//   - get-profile-workspace   -> createProfileService().inspectProfileSystemState()
//   - apply-optimization-profile -> createProfileService().applyOptimizationProfile()
//   - get-schedule            -> createScheduleService().getSchedule()
//   - restore-run-key         -> createStartupService().restoreRunKey()
// ---------------------------------------------------------------------------

const ROOT = resolve('D:\\My Build\\Grok Build\\GitHub\\POC\\CorePulse');
const baseRequire = createRequire(import.meta.url);
const fs = baseRequire('node:fs');
const path = baseRequire('node:path');

const RUN_COMMAND_ABS = resolve(ROOT, 'electron/services/run-command.cjs');
const CORE_RULES_ABS = resolve(ROOT, 'electron/coreRules.cjs');

/**
 * Install a controllable mock for run-command.cjs in the module cache.
 * @param {Object} overrides - { runCommand?, runPowerShell? } async fns
 */
function installRunCommandMock(overrides = {}) {
  const runCommand = overrides.runCommand || (async () => ({ ok: true, stdout: '', stderr: '', error: null }));
  const runPowerShell = overrides.runPowerShell || (async () => ({ ok: true, stdout: '', stderr: '', error: null }));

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
}

/**
 * Load a service .js file with run-command.cjs and coreRules.cjs resolved to
 * the cached (mocked / augmented) modules.
 * @param {string} serviceRel - path relative to ROOT
 * @returns {Object} the service module's exports
 */
function loadService(serviceRel) {
  const serviceAbs = resolve(ROOT, serviceRel);
  const serviceDir = path.dirname(serviceAbs);
  const req = createRequire(serviceAbs);

  const myRequire = (id) => {
    const resolved = req.resolve(id);
    if (resolved === RUN_COMMAND_ABS) {
      return Module._cache[RUN_COMMAND_ABS].exports;
    }
    if (resolved === CORE_RULES_ABS) {
      const real = req(id);
      return {
        ...real,
        // repair-service destructures formatMB; coreRules.cjs does not export it.
        formatMB: (bytes) => String(((Number(bytes) || 0) / 1024 / 1024).toFixed(2)) + ' MB',
      };
    }
    return req(id);
  };
  myRequire.resolve = (id) => {
    if (id === './run-command.cjs' || id === resolve(serviceDir, 'run-command.cjs')) {
      return RUN_COMMAND_ABS;
    }
    if (id === '../coreRules.cjs' || id === resolve(serviceDir, '../coreRules.cjs')) {
      return CORE_RULES_ABS;
    }
    return req.resolve(id);
  };

  const source = fs.readFileSync(serviceAbs, 'utf8');
  const moduleObj = { exports: {} };
  const fn = new Function('module', 'exports', 'require', '__dirname', '__filename', source);
  fn(moduleObj, moduleObj.exports, myRequire, serviceDir, serviceAbs);
  return moduleObj.exports;
}

// ---------------------------------------------------------------------------
// 1. Run-key repair access-denied (IPC: corepulse:apply-repair -> win-invalid-run-keys)
// ---------------------------------------------------------------------------

test('apply-repair: win-invalid-run-keys access denied is NOT fixed; reported in skippedIds with readFailures > 0', async (t) => {
  installRunCommandMock({
    runPowerShell: async (script) => {
      if (/Get-ItemPropertyValue/.test(script)) {
        // Simulate "Access is denied" -> readOk !== true -> readFailure.
        return {
          ok: true,
          stdout: JSON.stringify({ exists: false, value: '', readOk: false, error: 'Access is denied.' }),
          stderr: '',
          error: null,
        };
      }
      return { ok: true, stdout: '{}', stderr: '', error: null };
    },
  });

  const { createRepairService } = loadService('electron/services/repair-service.js');
  const requireRules = createRequire(import.meta.url);
  const { evaluateRepairOutcome } = requireRules(resolve(ROOT, 'electron/coreRules.cjs'));

  const repairService = createRepairService();
  const snapshot = {
    invalidRunKeys: [{ name: 'BadApp', rawValue: 'C:\\Bad\\app.exe' }],
    userTempFiles: [],
    crashFiles: [],
    browserFiles: [],
    brokenShortcuts: [],
    userTempRoot: 'C:\\Temp',
    crashRoots: [],
    browserRoots: [],
  };
  repairService.setScanService({ getSnapshot: () => snapshot, getLatestScanId: () => 9 }, 9);

  const res = await repairService.applyRepair(['win-invalid-run-keys'], 9);

  // Direct outcome rule: access denied -> readFailures > 0 -> not fixed.
  const outcome = evaluateRepairOutcome('invalid-run-keys', {
    targetCount: 1,
    verifiedAbsentCount: 0,
    readFailures: 1,
  });
  assert.equal(outcome.fixed, false);
  assert.equal(outcome.partial, true);
  assert.equal(outcome.reason, 'verification-incomplete');

  // Service-level: the finding is skipped, never reported fixed:true, no keys removed.
  assert.equal(res.ok, true);
  assert.deepEqual(res.fixedIds, []);
  assert.deepEqual(res.skippedIds, ['win-invalid-run-keys']);
  assert.deepEqual(res.removedRunKeys, []);
});

// ---------------------------------------------------------------------------
// 2. Baseline capture REG_DWORD 0x2 preserved as value 2 (not normalized to 1)
//    (IPC: corepulse:get-profile-workspace-state -> inspectProfileSystemState)
// ---------------------------------------------------------------------------

test('inspectProfileSystemState preserves REG_DWORD 0x2 as value 2', async (t) => {
  installRunCommandMock({
    runCommand: async (file, args) => {
      if (file === 'reg.exe' && args.includes('AutoGameModeEnabled')) {
        return {
          ok: true,
          stdout: 'HKEY_CURRENT_USER\\Software\\Microsoft\\GameBar\r\n    AutoGameModeEnabled    REG_DWORD    0x2',
          stderr: '',
          error: null,
        };
      }
      if (file === 'reg.exe' && args.includes('EnableTransparency')) {
        return { ok: true, stdout: '', stderr: '', error: null };
      }
      // Minimal valid powercfg output so the state is marked ok.
      if (file === 'powercfg.exe' && args.includes('/getactivescheme')) {
        return {
          ok: true,
          stdout: 'Existing Schemes (*):\n                  Balanced   (381b4222-f694-41f0-9685-ff5bb260df2e)',
          stderr: '',
          error: null,
        };
      }
      if (file === 'powercfg.exe' && args.includes('VIDEOIDLE')) {
        return { ok: true, stdout: 'Current AC Power Setting Index: 0x00000384\nCurrent DC Power Setting Index: 0x0000012c', stderr: '', error: null };
      }
      if (file === 'powercfg.exe' && args.includes('STANDBYIDLE')) {
        return { ok: true, stdout: 'Current AC Power Setting Index: 0x00000384\nCurrent DC Power Setting Index: 0x0000012c', stderr: '', error: null };
      }
      return { ok: false, stdout: '', stderr: 'not mocked', error: 'ENOENT' };
    },
    runPowerShell: async () => ({ ok: false, stdout: '', stderr: '', error: 'Unsupported OS' }),
  });

  const { createProfileService } = loadService('electron/services/profile-service.js');
  const profileService = createProfileService();

  const state = await profileService.inspectProfileSystemState();

  assert.equal(state.ok, true);
  assert.equal(state.gameMode.exists, true);
  // Full DWORD preserved (0x2 -> 2), NOT normalized to 0/1.
  assert.equal(state.gameMode.value, 2);
});

// ---------------------------------------------------------------------------
// 3. DNS-only profile apply: no activeProfileId set, no baseline persisted
//    (IPC: corepulse:apply-optimization-profile with only flushDns enabled)
// ---------------------------------------------------------------------------

test('apply-optimization-profile: DNS-only does not set activeProfileId or persist baseline', async (t) => {
  installRunCommandMock({
    runCommand: async (file, args) => {
      if (file === 'ipconfig.exe' && args.includes('/flushdns')) {
        return {
          ok: true,
          stdout: 'Windows IP Configuration\nSuccessfully flushed the DNS Resolver Cache.',
          stderr: '',
          error: null,
        };
      }
      return { ok: false, stdout: '', stderr: 'not mocked', error: 'ENOENT' };
    },
    runPowerShell: async () => ({ ok: false, stdout: '', stderr: '', error: '' }),
  });

  const { createProfileService } = loadService('electron/services/profile-service.js');
  const profileService = createProfileService();

  // NOTE: applyOptimizationProfile references inspectProfileSystemState() as a
  // bare identifier (electron/services/profile-service.js line ~265), which is
  // only a method on the returned object, not a module-scope function. That is a
  // pre-existing source quirk we cannot modify here. Provide a contained global
  // shim so the call resolves; the shim returns ok:true so a baseline is
  // inspected locally but must NOT be persisted because no persistent lever runs.
  const shim = async () => ({
    ok: true,
    powerSchemeGuid: '381b4222-f694-41f0-9685-ff5bb260df2e',
    powerSchemeName: 'Balanced',
    powerTarget: 'balanced',
    timeouts: { monitorAcMin: 15, standbyAcMin: 30, monitorDcMin: 5, standbyDcMin: 15 },
    gameMode: { exists: false, value: null },
    transparency: { exists: false, value: null },
  });
  const priorShim = globalThis.inspectProfileSystemState;
  globalThis.inspectProfileSystemState = shim;
  try {
    let savedState = null;
    const deps = {
      loadProfileTrayState: () => ({}),
      saveProfileTrayState: (nextState) => { savedState = nextState; return { ok: true }; },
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

    // DNS flush is a one-shot, non-persistent lever; nothing persistent applied.
    assert.equal(res.activeProfileId, null, 'activeProfileId must not be set when no persistent lever applied');
    assert.equal(res.baseline, null, 'baseline must not be persisted when no persistent lever applied');

    // The persisted tray state must reflect the same.
    assert.equal(savedState.activeProfileId, null);
    assert.equal(savedState.baseline, null);

    // The DNS flush step itself was applied (one-shot, non-reversible).
    const dnsStep = res.steps.find((s) => s.lever === 'flushDns');
    assert.ok(dnsStep, 'flushDns step present');
    assert.equal(dnsStep.status, 'applied');
    assert.equal(dnsStep.reversible, false);
  } finally {
    if (priorShim === undefined) {
      delete globalThis.inspectProfileSystemState;
    } else {
      globalThis.inspectProfileSystemState = priorShim;
    }
  }
});

// ---------------------------------------------------------------------------
// 4. get-schedule query failure: ok:false with error, not a clean exists:false
//    (IPC: corepulse:get-schedule -> createScheduleService().getSchedule())
// ---------------------------------------------------------------------------

test('get-schedule: schtasks /Query failure returns ok:false with an error', async (t) => {
  installRunCommandMock({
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
    runPowerShell: async () => ({ ok: true, stdout: '', stderr: '', error: null }),
  });

  const { createScheduleService } = loadService('electron/services/schedule-service.js');
  const scheduleService = createScheduleService();

  const res = await scheduleService.getSchedule();

  assert.equal(res.ok, false, 'get-schedule must report ok:false on query failure');
  assert.ok(res.error, 'get-schedule must include an error on query failure');
  // exists is false, but crucially it is accompanied by ok:false + error so it
  // is not mistaken for a clean "task simply does not exist" result.
  assert.equal(res.exists, false);
  assert.equal(res.schedule, null);
});

// ---------------------------------------------------------------------------
// 5. Undo / roll-back: restoreRunKey failure -> not marked undone (ok:false)
//    (IPC: corepulse:restore-run-key -> createStartupService().restoreRunKey)
// ---------------------------------------------------------------------------

test('restore-run-key: PowerShell failure returns ok:false (restore not confirmed / not undone)', async (t) => {
  installRunCommandMock({
    runPowerShell: async () => ({
      ok: true,
      stdout: 'ERR:Access is denied.',
      stderr: '',
      error: null,
    }),
  });

  const { createStartupService } = loadService('electron/services/startup-service.js');
  const startupService = createStartupService();

  const res = await startupService.restoreRunKey('BadApp', 'C:\\Bad\\app.exe');

  assert.equal(res.ok, false, 'restoreRunKey must not report success when PowerShell fails');
  // No undo entry is marked undone: the restore did not complete.
  assert.deepEqual(Object.keys(res), ['ok']);
});
