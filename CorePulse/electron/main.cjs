'use strict';

const { app, BrowserWindow, ipcMain, shell, Notification } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// ============================================================================
// Service imports (all CommonJS .cjs for compatibility with "type": "module")
// ============================================================================

const { createWindow, showMainWindow, getMainWindow } = require('./services/window.cjs');
const { initTray } = require('./services/tray.cjs');
const { createScanService } = require('./services/scan-service.cjs');
const { createRepairService, setShell: setRepairShell } = require('./services/repair-service.cjs');
const { createProfileService } = require('./services/profile-service.cjs');
const { createScheduleService } = require('./services/schedule-service.cjs');
const { createDiskService } = require('./services/disk-service.cjs');
const { createStartupService } = require('./services/startup-service.cjs');
const { createTelemetryService } = require('./services/telemetry-service.cjs');
const { createBatteryService } = require('./services/battery-service.cjs');
const { registerPowerProfileIPC } = require('./services/power-service.cjs');
const { runCommand, runPowerShell, sleep } = require('./services/run-command.cjs');

const {
  applyRepairSchema,
  setScheduleSchema,
  endProcessSchema,
  toggleStartupAppSchema,
  applyOptimizationProfileSchema,
  cleanDiskTargetSchema,
  trashFileSchema,
} = require('./services/validation/schemas.cjs');

// Pure functions used directly in main.cjs
const {
  isValidProfileId,
  sanitizeProfileLevers,
  shouldHideWindowOnClose,
  normalizeProcessName,
  isProtectedProcess,
} = require('./coreRules.cjs');

const IS_WIN = process.platform === 'win32';

// ============================================================================
// Service instances
// ============================================================================

const scanService = createScanService();
const repairService = createRepairService();
const profileService = createProfileService();
const scheduleService = createScheduleService({
  getUserDataDir: () => app.getPath('userData'),
});
const diskService = createDiskService();
const startupService = createStartupService();
const telemetryService = createTelemetryService();
const batteryService = createBatteryService();

// Give repair service access to Electron's shell for trashItem and scan snapshots
setRepairShell(shell);
repairService.setScanService(scanService);

// ============================================================================
// Runtime state
// ============================================================================

let isRunningAsAdmin = false;
let activeOperation = 'idle'; // 'idle' | 'scanning' | 'repairing'
let isQuitting = false;
let trayModuleRef = null;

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
// IPC payload validation helper
// ============================================================================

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
// Profile & Tray Persistence (Atomic Writes + Safe Defaults)
// ============================================================================

function defaultProfileTrayState() {
  return {
    activeProfileId: null,
    customLevers: {},
    baseline: null,
    minimizeToTrayOnClose: true,
    hasShownTrayHint: false,
  };
}

const profileDeps = {
  loadProfileTrayState: () => {
    const defaults = defaultProfileTrayState();
    try {
      const file = path.join(app.getPath('userData'), 'profile-tray-state.json');
      if (!fs.existsSync(file)) return defaults;
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!parsed || typeof parsed !== 'object') return defaults;
      return {
        ...defaults,
        ...parsed,
        minimizeToTrayOnClose:
          typeof parsed.minimizeToTrayOnClose === 'boolean'
            ? parsed.minimizeToTrayOnClose
            : true,
      };
    } catch {
      return defaults;
    }
  },
  saveProfileTrayState: (nextState) => {
    const file = path.join(app.getPath('userData'), 'profile-tray-state.json');
    const tmpFile = `${file}.tmp`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmpFile, JSON.stringify(nextState, null, 2), 'utf8');
      fs.renameSync(tmpFile, file);
      return { ok: true };
    } catch (err) {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // Ignore cleanup failure
      }
      return { ok: false, error: err instanceof Error ? err.message : 'Write failed' };
    }
  },
  notifyRenderer: (channel, payload) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed() && win.webContents) {
      try {
        win.webContents.send(channel, payload);
      } catch {
        // Ignore renderer teardown races
      }
    }
  },
  showTrayNotification: (title, body) => {
    if (trayModuleRef && typeof trayModuleRef.showTrayNotification === 'function') {
      trayModuleRef.showTrayNotification(title, body);
      return;
    }
    if (Notification.isSupported()) {
      const note = new Notification({ title, body, silent: true });
      note.show();
    }
  },
  rebuildTrayMenu: () => {
    if (trayModuleRef) trayModuleRef.rebuildTrayMenu();
  },
};

function handleWindowClose(event) {
  const persisted = profileDeps.loadProfileTrayState();
  if (
    shouldHideWindowOnClose(persisted.minimizeToTrayOnClose, isQuitting) &&
    trayModuleRef &&
    trayModuleRef.hasActiveTray()
  ) {
    event.preventDefault();
    trayModuleRef.hideWindowToTray();
  }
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

  // Re-acquire single-instance lock if elevation was declined or failed
  app.requestSingleInstanceLock();
  const errMsg = res.stdout?.startsWith('ERR:')
    ? res.stdout.slice(4)
    : res.stderr || res.error || 'Elevation was declined or cancelled.';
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
      error:
        activeOperation === 'repairing'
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
      error:
        activeOperation === 'scanning'
          ? 'Wait for the active scan to finish or cancel it before repairing.'
          : 'A repair operation is already running.',
      fixedIds: [],
      skippedIds: [],
      partialResults: {},
      reclaimedMB: 0,
      removedFiles: 0,
      lockedFiles: 0,
      removedRunKeys: [],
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
  const normalized = typeof targetId === 'string' ? { targetId } : targetId;
  const validation = validatePayload(cleanDiskTargetSchema, normalized);
  if (!validation.ok) {
    return validation;
  }

  if (isBusy()) {
    return {
      ok: false,
      partial: false,
      error: 'Another scan or repair operation is currently running.',
      freedGB: 0,
      freedMB: 0,
      removedFiles: 0,
      skippedFiles: 0,
    };
  }
  setBusy('repairing');
  try {
    return await diskService.cleanDiskTarget(validation.data.targetId);
  } finally {
    clearBusy();
  }
});

// ============================================================================
// IPC: Battery Health (Windows WMI / CIM)
// ============================================================================

ipcMain.handle('corepulse:get-battery-health', async () => {
  if (!IS_WIN) return null;
  return batteryService.getBatteryHealth();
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

  const { pid, name, force = false } = validation.data;
  const expectedName = normalizeProcessName(name);

  if (!Number.isInteger(pid) || pid <= 4) {
    return { ok: false, error: 'Protected Windows system PID cannot be terminated.' };
  }
  if (isProtectedProcess(expectedName, pid)) {
    return { ok: false, error: 'Protected Windows system process cannot be terminated.' };
  }

  const queryLiveProcess = async () => {
    const verifyRes = await runPowerShell(
      `
        try {
          $p = Get-Process -Id ([int]$env:CP_PID) -ErrorAction Stop
          $ticks = $null
          try { $ticks = [string]$p.StartTime.ToUniversalTime().Ticks } catch {}
          @{ exists = $true; name = [string]$p.ProcessName; startTicks = $ticks } | ConvertTo-Json -Compress
        } catch {
          @{ exists = $false; name = ''; startTicks = $null } | ConvertTo-Json -Compress
        }
      `,
      6000,
      { CP_PID: String(pid) }
    );
    try {
      return { ok: true, proc: JSON.parse(verifyRes.stdout || '{}') };
    } catch {
      return { ok: false, proc: null };
    }
  };

  const initialQuery = await queryLiveProcess();
  if (!initialQuery.ok || !initialQuery.proc) {
    return { ok: false, error: 'Could not verify live process identity before termination.' };
  }
  const liveProc = initialQuery.proc;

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

  // Attempt graceful termination first unless forced explicitly
  if (!force) {
    await runCommand('taskkill.exe', ['/PID', String(pid)], 6000);
    await sleep(800);

    const recheckQuery = await queryLiveProcess();
    if (!recheckQuery.ok || !recheckQuery.proc) {
      return {
        ok: false,
        error: 'Could not re-verify live process identity after graceful close attempt.',
      };
    }

    const afterProc = recheckQuery.proc;
    if (!afterProc.exists) {
      return { ok: true, graceful: true, error: null };
    }

    const afterName = normalizeProcessName(afterProc.name);
    const startTimeChanged =
      Boolean(liveProc.startTicks) &&
      Boolean(afterProc.startTicks) &&
      afterProc.startTicks !== liveProc.startTicks;

    // Original process exited and Windows reassigned its PID to another process
    if (afterName !== liveName || startTimeChanged) {
      return { ok: true, graceful: true, error: null };
    }

    if (isProtectedProcess(afterName, pid)) {
      return {
        ok: false,
        error: `Refused: "${afterProc.name}" (PID ${pid}) is a protected Windows process.`,
      };
    }
  }

  const res = await runCommand('taskkill.exe', ['/PID', String(pid), '/F'], 10000);
  return {
    ok: res.ok,
    graceful: false,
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

ipcMain.handle('corepulse:get-profile-workspace-state', async () => {
  const currentState = await profileService.inspectProfileSystemState();
  const persisted = profileDeps.loadProfileTrayState();
  return {
    ok: true,
    currentState,
    activeProfileId: persisted.activeProfileId || null,
    customLevers: persisted.customLevers || {},
    baseline: persisted.baseline || null,
    trayPrefs: { minimizeToTrayOnClose: persisted.minimizeToTrayOnClose },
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
  const persisted = profileDeps.loadProfileTrayState();
  const sanitized = sanitizeProfileLevers(profileId, payload?.levers);
  const nextCustomLevers = { ...(persisted.customLevers || {}), [profileId]: sanitized };
  const saveResult = profileDeps.saveProfileTrayState({
    ...persisted,
    customLevers: nextCustomLevers,
  });
  if (!saveResult.ok) {
    return { ok: false, error: saveResult.error || 'Failed to persist profile levers.' };
  }
  if (trayModuleRef) trayModuleRef.rebuildTrayMenu();
  return { ok: true, profileId, levers: sanitized, customLevers: nextCustomLevers };
});

ipcMain.handle('corepulse:reset-profile-levers', async (_event, payload) => {
  const profileId = payload?.profileId;
  if (!isValidProfileId(profileId)) {
    return { ok: false, error: 'Unknown profile ID.' };
  }
  const defaults = profileService.getDefaultProfileLevers(profileId);
  const persisted = profileDeps.loadProfileTrayState();
  const nextCustomLevers = { ...(persisted.customLevers || {}), [profileId]: defaults };
  const saveResult = profileDeps.saveProfileTrayState({
    ...persisted,
    customLevers: nextCustomLevers,
  });
  if (!saveResult.ok) {
    return { ok: false, error: saveResult.error || 'Failed to persist profile levers.' };
  }
  if (trayModuleRef) trayModuleRef.rebuildTrayMenu();
  return { ok: true, profileId, levers: defaults, customLevers: nextCustomLevers };
});

ipcMain.handle('corepulse:set-tray-prefs', async (_event, payload) => {
  const minimizeToTrayOnClose =
    typeof payload?.minimizeToTrayOnClose === 'boolean' ? payload.minimizeToTrayOnClose : true;
  const persisted = profileDeps.loadProfileTrayState();
  const saveResult = profileDeps.saveProfileTrayState({ ...persisted, minimizeToTrayOnClose });
  if (!saveResult.ok) {
    return { ok: false, error: saveResult.error || 'Failed to persist tray preferences.' };
  }
  if (trayModuleRef) trayModuleRef.rebuildTrayMenu();
  return { ok: true, trayPrefs: { minimizeToTrayOnClose } };
});

ipcMain.handle('corepulse:minimize-to-tray', async () => {
  if (trayModuleRef) {
    trayModuleRef.ensureSystemTray();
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

registerPowerProfileIPC(ipcMain, profileService, profileDeps);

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

  createWindow({ onClose: handleWindowClose });

  const tray = initTray({
    mainWindow: getMainWindow,
    showMainWindow,
    state: {
      get isQuitting() {
        return isQuitting;
      },
      get profileOpBusy() {
        return profileService.isBusy();
      },
      get busyProfileId() {
        return profileService.getBusyProfileId();
      },
      get restoringBaseline() {
        return profileService.isRestoringBaseline();
      },
      get lastKnownPowerName() {
        return profileService.getLastKnownPowerName();
      },
      get isRunningAsAdmin() {
        return isRunningAsAdmin;
      },
    },
    actions: {
      executeOptimizationProfile: (id, levers, source) =>
        profileService.applyOptimizationProfile(id, levers, source, profileDeps),
      executeRestoreProfileBaseline: (source) =>
        profileService.restoreProfileBaseline(source, profileDeps),
      executeQuickFlushDns: (source) => profileService.flushDns(source),
      loadProfileTrayState: profileDeps.loadProfileTrayState,
      saveProfileTrayState: profileDeps.saveProfileTrayState,
      notifyRenderer: profileDeps.notifyRenderer,
      requestQuit: () => {
        isQuitting = true;
        app.quit();
      },
    },
  });
  trayModuleRef = tray;

  setImmediate(() => {
    tray.ensureSystemTray();
  });

  if (IS_WIN) {
    runPowerShell(
      `([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)`,
      8000
    )
      .then((res) => {
        isRunningAsAdmin = res.ok && res.stdout.trim().toLowerCase() === 'true';
      })
      .catch(() => {
        isRunningAsAdmin = false;
      });
    profileService
      .inspectProfileSystemState()
      .then(() => {
        if (trayModuleRef) trayModuleRef.rebuildTrayMenu();
      })
      .catch(() => null);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow({ onClose: handleWindowClose });
    } else {
      showMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  const state = profileDeps.loadProfileTrayState();
  if (
    shouldHideWindowOnClose(state.minimizeToTrayOnClose, isQuitting) &&
    trayModuleRef &&
    trayModuleRef.hasActiveTray()
  ) {
    return;
  }
  if (process.platform !== 'darwin') app.quit();
});
