'use strict';

const { app, BrowserWindow, ipcMain, shell, Notification } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');

// ============================================================================
// Service imports
// ============================================================================

const { createWindow, showMainWindow, getMainWindow, resolveAppIconPath } = require('./services/window.js');
const { initTray } = require('./services/tray.js');
const { createScanService } = require('./services/scan-service.js');
const { createRepairService } = require('./services/repair-service.js');
const { setShell: setRepairShell } = require('./services/repair-service.js');
const { createProfileService } = require('./services/profile-service.js');
const { createScheduleService } = require('./services/schedule-service.js');
const { createDiskService } = require('./services/disk-service.js');
const { createStartupService } = require('./services/startup-service.js');
const { createTelemetryService } = require('./services/telemetry-service.js');
const { registerPowerProfileIPC } = require('./services/power-service.js');
const { runPowerShell } = require('./services/run-command.cjs');

// Pure functions still needed directly in main.cjs
const {
  isValidProfileId,
  PROFILE_IDS,
  PROFILE_META,
  isValidPowerGuid,
  shouldHideWindowOnClose,
  buildTrayTooltip,
  normalizeProcessName,
  isProtectedProcess,
  resolveRunCommandExecutable,
} = require('./coreRules.cjs');

const IS_WIN = process.platform === 'win32';

// ============================================================================
// Startup timing marks
// ============================================================================

const STARTUP_MARKS = {
  appReady: null,
  windowCreated: null,
  trayCreated: null,
  adminChecked: null,
  profileInspected: null,
  rendererHydrated: null,
};
function mark(name) {
  STARTUP_MARKS[name] = process.hrtime.bigint();
  try {
    console.log(`[CorePulse startup] ${name}: ${Number(STARTUP_MARKS[name] - STARTUP_MARKS.appReady) / 1e6}ms`);
  } catch {}
}

// ============================================================================
// Service instances
// ============================================================================

const scanService = createScanService();
const repairService = createRepairService();
const profileService = createProfileService();
const scheduleService = createScheduleService();
const diskService = createDiskService();
const startupService = createStartupService();
const telemetryService = createTelemetryService();

// Give repair service access to Electron's shell for trashItem
setRepairShell(shell);

// Share scan snapshot access with repair service via scanService
repairService.setSnapshots(
  scanService,
  scanService.getLatestScanId()
);

// ============================================================================
// Runtime state
// ============================================================================

let isRunningAsAdmin = false;
let activeOperation = 'idle'; // 'idle' | 'scanning' | 'repairing'
let isQuitting = false;
let profileOpBusy = false;
let restoringBaseline = false;
let busyProfileId = null;
let lastKnownPowerName = null;
let trayModuleRef = null;

// ============================================================================
// Busy-state helpers
// ============================================================================

function isBusy() {
  return activeOperation !== 'idle';
}

function setBusy(operation) {
  activeOperation = operation;
}

function clearBusy() {
  activeOperation = 'idle';
}

// ============================================================================
// runCommand helper (inline for end-process handler)
// ============================================================================

function runCommand(file, args, timeoutMs = 20000, extraEnv = null) {
  return new Promise((resolve) => {
    const env = extraEnv ? { ...process.env, ...extraEnv } : process.env;
    execFile(
      file,
      args,
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, env },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          stdout: (stdout || '').trim(),
          stderr: (stderr || '').trim(),
          error: error ? error.message : null,
        });
      }
    );
  });
}

// ============================================================================
// IPC payload validation (Phase 3)
// ============================================================================

const {
  applyRepairSchema,
  setScheduleSchema,
  endProcessSchema,
  toggleStartupAppSchema,
  applyOptimizationProfileSchema,
  cleanDiskTargetSchema,
  trashFileSchema,
} = require('./services/validation/schemas.js');

/**
 * Validate an IPC payload against a zod schema before touching
 * PowerShell / fs / registry service logic.
 *
 * @returns {Object} { ok: true, data } on success, or
 *   { ok: false, error: 'invalid-payload', details: [{ path, message }, ...] } on failure.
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

// ============================================================================
// IPC: Administrator Privilege Status & UAC Relaunch
// ============================================================================

ipcMain.handle('corepulse:get-privilege-status', async () => {
  if (IS_WIN) {
    const res = await runPowerShell(
      `([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`,
      8000
    );
    isRunningAsAdmin = res.ok && res.stdout.trim().toLowerCase() === 'true';
  }
  return { isAdmin: isRunningAsAdmin, platform: process.platform };
});

ipcMain.handle('corepulse:relaunch-as-admin', async () => {
  app.releaseSingleInstanceLock();
  const res = await runPowerShell(
    `
      try {
        $argList = @()
        if ($env:CP_RELAUNCH_ARGS) {
          $argList = @(ConvertFrom-Json $env:CP_RELAUNCH_ARGS)
        }
        if ($argList.Count -gt 0) {
          Start-Process -FilePath $env:CP_EXEC_PATH -ArgumentList $argList -Verb RunAs -ErrorAction Stop
        } else {
          Start-Process -FilePath $env:CP_EXEC_PATH -Verb RunAs -ErrorAction Stop
        }
        'OK'
      } catch {
        "ERR:$($_.Exception.Message)"
      }
    `,
    15000,
    {
      CP_EXEC_PATH: process.execPath,
      CP_RELAUNCH_ARGS: JSON.stringify(process.argv.slice(1)),
    }
  );

  if (res.ok && res.stdout.includes('OK')) {
    isQuitting = true;
    if (trayModuleRef) trayModuleRef.destroyTray();
    setTimeout(() => app.quit(), 150);
    return { ok: true, error: null };
  }
  const errMsg = res.stdout?.startsWith('ERR:') ? res.stdout.slice(4) : res.stderr || res.error || 'Elevation was declined or cancelled.';
  return { ok: false, error: errMsg };
});

// ============================================================================
// IPC: Diagnostic Scan & Cancellation
// ============================================================================

ipcMain.handle('corepulse:scan-system', async () => {
  if (isBusy()) {
    return {
      ok: false,
      busy: true,
      error: activeOperation === 'repairing'
        ? 'Cannot start a scan while a repair is currently running.'
        : 'A diagnostic scan is already in progress.',
    };
  }

  const scanId = scanService.nextScanId();
  setBusy('scanning');

  try {
    const result = await scanService.performSystemScan(scanId);
    if (!result || scanService.isCancelled(scanId)) {
      return { ok: false, cancelled: true, scanId };
    }
    return { ok: true, ...result };
  } finally {
    scanService.clearCancelled(scanId);
    clearBusy();
  }
});

ipcMain.handle('corepulse:cancel-scan', async (_event, scanId) => {
  const res = scanService.cancelScan(scanId);
  if (res.ok) {
    clearBusy();
  }
  return res;
});

// ============================================================================
// IPC: Per-Finding Repair Engine
// ============================================================================

ipcMain.handle('corepulse:apply-repair', async (_event, payload) => {
  // Normalize legacy array-shaped payloads, then validate at the boundary.
  const normalized = Array.isArray(payload) ? { findingIds: payload } : payload;
  const validation = validatePayload(applyRepairSchema, normalized);
  if (!validation.ok) {
    return validation;
  }
  const { findingIds, scanId } = validation.data;

  if (isBusy()) {
    return {
      ok: false,
      busy: true,
      error: activeOperation === 'scanning'
        ? 'Wait for the active scan to finish or cancel it before repairing.'
        : 'A repair operation is already running.',
      fixedIds: [], skippedIds: [], partialResults: {},
      reclaimedMB: 0, removedFiles: 0, lockedFiles: 0, removedRunKeys: [],
    };
  }

  setBusy('repairing');

  try {
    const requestedScanId = typeof scanId === 'number' ? scanId : scanService.getLatestScanId();
    return await repairService.applyRepair(findingIds, requestedScanId);
  } finally {
    clearBusy();
  }
});

// ============================================================================
// IPC: Startup Apps via Windows Native StartupApproved\Run
// ============================================================================

ipcMain.handle('corepulse:get-startup-apps', async () => {
  if (!IS_WIN) return null;
  return startupService.getStartupApps();
});

ipcMain.handle('corepulse:toggle-startup-app', async (_event, payload) => {
  const validation = validatePayload(toggleStartupAppSchema, payload);
  if (!validation.ok) {
    return validation;
  }
  if (!IS_WIN) {
    return { ok: false, error: 'Startup apps are only available on Windows desktop.' };
  }
  const { name, enable } = validation.data;
  return startupService.toggleStartupApp(name, enable);
});

ipcMain.handle('corepulse:restore-run-key', async (_event, payload) => {
  if (!IS_WIN || !payload || typeof payload.name !== 'string' || typeof payload.command !== 'string') {
    return { ok: false, error: 'Invalid startup key payload.' };
  }
  return startupService.restoreRunKey(payload.name, payload.command);
});

// ============================================================================
// IPC: Real Drive C:\ Breakdown & Disk Cleanup
// ============================================================================

ipcMain.handle('corepulse:get-disk-info', async () => {
  if (!IS_WIN) return null;
  return diskService.getDiskInfo();
});

ipcMain.handle('corepulse:clean-disk-target', async (_event, targetId) => {
  // Preload sends a raw string; normalize to the { targetId } schema shape.
  const normalized = typeof targetId === 'string' ? { targetId } : targetId;
  const validation = validatePayload(cleanDiskTargetSchema, normalized);
  if (!validation.ok) {
    return validation;
  }

  if (isBusy()) {
    return {
      ok: false, partial: false,
      error: 'Another scan or repair operation is currently running.',
      freedGB: 0, freedMB: 0, removedFiles: 0, skippedFiles: 0,
    };
  }
  setBusy('repairing');
  try {
    return diskService.cleanDiskTarget(validation.data.targetId);
  } finally {
    clearBusy();
  }
});

// ============================================================================
// IPC: Live Telemetry & Protected Process Management
// ============================================================================

ipcMain.handle('corepulse:get-telemetry', async () => {
  return telemetryService.getTelemetry();
});

ipcMain.handle('corepulse:end-process', async (_event, payload) => {
  const validation = validatePayload(endProcessSchema, payload);
  if (!validation.ok) {
    return validation;
  }
  if (!IS_WIN) {
    return { ok: false, error: 'Process termination is only available on Windows.' };
  }

  const { pid, name } = validation.data;
  const expectedName = normalizeProcessName(name);

  if (!Number.isInteger(pid) || pid <= 4) {
    return { ok: false, error: 'Protected Windows system PID cannot be terminated.' };
  }
  if (isProtectedProcess(expectedName, pid)) {
    return { ok: false, error: 'Protected Windows system process cannot be terminated.' };
  }

  const verifyRes = await runPowerShell(
    `
      try {
        $p = Get-Process -Id ([int]$env:CP_PID) -ErrorAction Stop
        @{ exists = $true; name = [string]$p.ProcessName } | ConvertTo-Json -Compress
      } catch {
        @{ exists = $false } | ConvertTo-Json -Compress
      }
    `,
    6000,
    { CP_PID: String(pid) }
  );

  let liveProc = { exists: false, name: '' };
  try {
    liveProc = JSON.parse(verifyRes.stdout || '{}');
  } catch {
    return { ok: false, error: 'Could not verify live process identity before termination.' };
  }

  if (!liveProc.exists) {
    return { ok: false, error: `Process PID ${pid} is no longer running.` };
  }

  const liveName = normalizeProcessName(liveProc.name);
  if (isProtectedProcess(liveName, pid)) {
    return { ok: false, error: `Refused: "${liveProc.name}" (PID ${pid}) is a protected Windows process.` };
  }
  if (expectedName && liveName !== expectedName) {
    return {
      ok: false,
      error: `Refused: PID ${pid} now belongs to "${liveProc.name}" instead of "${name}".`,
    };
  }

  const res = await runCommand('taskkill.exe', ['/PID', String(pid), '/F'], 10000);
  return {
    ok: res.ok,
    error: res.ok ? null : res.stderr || res.error || 'Failed to terminate process.',
  };
});

// ============================================================================
// IPC: Windows Task Scheduler
// ============================================================================

ipcMain.handle('corepulse:get-schedule', async () => {
  return scheduleService.getSchedule();
});

ipcMain.handle('corepulse:get-scheduled-history', async () => {
  return scheduleService.getScheduledHistory();
});

ipcMain.handle('corepulse:set-schedule', async (_event, schedule) => {
  const validation = validatePayload(setScheduleSchema, schedule);
  if (!validation.ok) {
    return validation;
  }
  if (!IS_WIN) {
    return { ok: false, error: 'Windows Task Scheduler is only available on Windows desktop.' };
  }
  return scheduleService.setSchedule(validation.data, isRunningAsAdmin, process.execPath);
});

// ============================================================================
// IPC: Profile Optimization & Baseline
// ============================================================================

const profileDeps = {
  loadProfileTrayState: () => {
    try {
      const file = path.join(app.getPath('userData'), 'profile-tray-state.json');
      if (!fs.existsSync(file)) return null;
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch { return null; }
  },
  saveProfileTrayState: (nextState) => {
    try {
      const file = path.join(app.getPath('userData'), 'profile-tray-state.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmpFile = file + '.tmp';
      fs.writeFileSync(tmpFile, JSON.stringify(nextState, null, 2), 'utf8');
      fs.renameSync(tmpFile, file); // atomic on same volume
      return { ok: true };
    } catch (err) {
      // Attempt cleanup of temp file
      try {
        const tmpFile = path.join(app.getPath('userData'), 'profile-tray-state.json.tmp');
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {}
      return { ok: false, error: err instanceof Error ? err.message : 'Write failed' };
    }
  },
  notifyRenderer: (channel, payload) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed() && win.webContents) {
      try { win.webContents.send(channel, payload); } catch {}
    }
  },
  showTrayNotification: (title, body) => {
    if (Notification.isSupported()) {
      const note = new Notification({ title, body, silent: true });
      note.show();
    }
  },
  rebuildTrayMenu: () => {
    if (trayModuleRef) trayModuleRef.rebuildTrayMenu();
  },
};

ipcMain.handle('corepulse:get-profile-workspace-state', async () => {
  const currentState = await profileService.inspectProfileSystemState();
  const persisted = profileDeps.loadProfileTrayState();
  return {
    ok: true,
    currentState,
    activeProfileId: persisted?.activeProfileId || null,
    customLevers: persisted?.customLevers || {},
    baseline: persisted?.baseline || null,
    trayPrefs: { minimizeToTrayOnClose: persisted?.minimizeToTrayOnClose ?? true },
  };
});

ipcMain.handle('corepulse:apply-optimization-profile', async (_event, payload) => {
  const validation = validatePayload(applyOptimizationProfileSchema, payload);
  if (!validation.ok) {
    return validation;
  }
  const { profileId, levers } = validation.data;
  return profileService.applyOptimizationProfile(profileId, levers, 'ui', profileDeps);
});

ipcMain.handle('corepulse:restore-profile-baseline', async () => {
  return profileService.restoreProfileBaseline('ui', profileDeps);
});

ipcMain.handle('corepulse:save-profile-levers', async (_event, payload) => {
  const profileId = payload?.profileId;
  if (!isValidProfileId(profileId)) {
    return { ok: false, error: 'Unknown profile ID.' };
  }
  const persisted = profileDeps.loadProfileTrayState() || {};
  const nextLevers = payload?.levers || null;
  const nextCustomLevers = { ...(persisted.customLevers || {}), [profileId]: nextLevers };
  const saveResult = profileDeps.saveProfileTrayState({ ...persisted, customLevers: nextCustomLevers });
  if (!saveResult.ok) {
    return { ok: false, error: saveResult.error || 'Failed to persist profile levers.' };
  }
  if (trayModuleRef) trayModuleRef.rebuildTrayMenu();
  return { ok: true, profileId, levers: nextLevers, customLevers: nextCustomLevers };
});

ipcMain.handle('corepulse:reset-profile-levers', async (_event, payload) => {
  const profileId = payload?.profileId;
  if (!isValidProfileId(profileId)) {
    return { ok: false, error: 'Unknown profile ID.' };
  }
  const defaults = profileService.getDefaultProfileLevers()[profileId];
  const persisted = profileDeps.loadProfileTrayState() || {};
  const nextCustomLevers = { ...(persisted.customLevers || {}), [profileId]: defaults };
  const saveResult = profileDeps.saveProfileTrayState({ ...persisted, customLevers: nextCustomLevers });
  if (!saveResult.ok) {
    return { ok: false, error: saveResult.error || 'Failed to persist profile levers.' };
  }
  if (trayModuleRef) trayModuleRef.rebuildTrayMenu();
  return { ok: true, profileId, levers: defaults, customLevers: nextCustomLevers };
});

ipcMain.handle('corepulse:set-tray-prefs', async (_event, payload) => {
  const minimizeToTrayOnClose = typeof payload?.minimizeToTrayOnClose === 'boolean'
    ? payload.minimizeToTrayOnClose
    : true;
  const persisted = profileDeps.loadProfileTrayState() || {};
  const saveResult = profileDeps.saveProfileTrayState({ ...persisted, minimizeToTrayOnClose });
  if (!saveResult.ok) {
    return { ok: false, error: saveResult.error || 'Failed to persist tray preferences.' };
  }
  if (trayModuleRef) trayModuleRef.rebuildTrayMenu();
  return { ok: true, trayPrefs: { minimizeToTrayOnClose } };
});

ipcMain.handle('corepulse:minimize-to-tray', async () => {
  if (trayModuleRef) {
    trayModuleRef.hideWindowToTray();
  }
  return { ok: true };
});

ipcMain.handle('corepulse:flush-dns', async () => {
  return profileService.flushDns('ui');
});

// ============================================================================
// IPC: Large File Hunter
// ============================================================================

ipcMain.handle('corepulse:scan-large-files', async (_event, minSizeMB = 50) => {
  return diskService.scanLargeFiles(minSizeMB);
});

ipcMain.handle('corepulse:trash-file', async (_event, filePath) => {
  // Preload sends a raw string; normalize to the { filePath } schema shape.
  const normalized = typeof filePath === 'string' ? { filePath } : filePath;
  const validation = validatePayload(trashFileSchema, normalized);
  if (!validation.ok) {
    return validation;
  }
  return diskService.trashFile(validation.data.filePath, shell);
});

ipcMain.handle('corepulse:show-in-folder', async (_event, filePath) => {
  return diskService.showInFolder(filePath, shell);
});

// ============================================================================
// IPC: Legacy power-profile handlers
// ============================================================================

registerPowerProfileIPC(ipcMain);

// ============================================================================
// App Lifecycle
// ============================================================================

const isScheduledScanRun = process.argv.includes('--scheduled-scan');

if (!isScheduledScanRun) {
  const hasLock = app.requestSingleInstanceLock();
  if (!hasLock) {
    isQuitting = true;
    app.quit();
  } else {
    app.on('second-instance', () => {
      showMainWindow();
    });
  }
}

app.on('before-quit', () => {
  isQuitting = true;
  if (trayModuleRef) trayModuleRef.destroyTray();
});

app.whenReady().then(async () => {
  mark('appReady');

  if (isScheduledScanRun) {
    if (IS_WIN) {
      const res = await runPowerShell(
        `([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`,
        8000
      );
      isRunningAsAdmin = res.ok && res.stdout.trim().toLowerCase() === 'true';
    }
    await scheduleService.runScheduledScanHeadless(async () => {
      const scanId = scanService.nextScanId();
      return scanService.performSystemScan(scanId);
    });
    app.quit();
    return;
  }

  createWindow();
  mark('windowCreated');

  // Initialize tray (deferred off critical path via setImmediate)
  const tray = initTray({
    mainWindow: getMainWindow,
    showMainWindow,
    state: {
      get appTray() { return trayModuleRef ? trayModuleRef.appTray : null; },
      get isQuitting() { return isQuitting; },
      get profileOpBusy() { return profileOpBusy; },
      get busyProfileId() { return busyProfileId; },
      get restoringBaseline() { return restoringBaseline; },
      get lastKnownPowerName() { return lastKnownPowerName; },
      get isRunningAsAdmin() { return isRunningAsAdmin; },
    },
    actions: {
      executeOptimizationProfile: (id, levers, source) => profileService.applyOptimizationProfile(id, levers, source, profileDeps),
      executeRestoreProfileBaseline: (source) => profileService.restoreProfileBaseline(source, profileDeps),
      executeQuickFlushDns: (source) => profileService.flushDns(source),
      loadProfileTrayState: profileDeps.loadProfileTrayState,
      saveProfileTrayState: profileDeps.saveProfileTrayState,
      notifyRenderer: profileDeps.notifyRenderer,
      rebuildTrayMenuRef: () => {},
    },
  });
  trayModuleRef = tray;

  setImmediate(() => {
    tray.ensureSystemTray();
    mark('trayCreated');
  });

  if (IS_WIN) {
    runPowerShell(
      `([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`,
      8000
    ).then((res) => {
      isRunningAsAdmin = res.ok && res.stdout.trim().toLowerCase() === 'true';
      mark('adminChecked');
    }).catch(() => {
      isRunningAsAdmin = false;
      mark('adminChecked');
    });
    profileService.inspectProfileSystemState().then(() => {
      mark('profileInspected');
      if (trayModuleRef) trayModuleRef.rebuildTrayMenu();
    }).catch(() => null);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    } else {
      showMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  const state = profileDeps.loadProfileTrayState();
  if (shouldHideWindowOnClose(state?.minimizeToTrayOnClose, isQuitting) && trayModuleRef) {
    return;
  }
  if (process.platform !== 'darwin') app.quit();
});
