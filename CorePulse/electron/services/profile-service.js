'use strict';

const fs = require('node:fs');
const os = require('node:os');
const { runCommand, runPowerShell } = require('./run-command.cjs');
const {
  POWER_PLAN_GUIDS,
  PROFILE_IDS,
  PROFILE_META,
  DEFAULT_PROFILE_LEVERS,
  isValidProfileId,
  isValidPowerGuid,
  sanitizeProfileLevers,
  cloneDefaultLevers,
  parsePowercfgActiveScheme,
  parsePowercfgTimeoutOutput,
  parseRegDwordOutput,
  evaluateProfileApplyOutcome,
  planBaselineRestoreSteps,
} = require('../coreRules.cjs');

const GAME_MODE_REG_PATH = 'HKCU\\Software\\Microsoft\\GameBar';
const GAME_MODE_REG_VALUE = 'AutoGameModeEnabled';
const TRANSPARENCY_REG_PATH = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';
const TRANSPARENCY_REG_VALUE = 'EnableTransparency';

let lastKnownPowerName = null;

/**
 * Inspect the current Windows profile system state (power scheme, timeouts, registry).
 * @returns {Promise<Object>}
 */
async function inspectProfileSystemStateImpl() {
  if (process.platform !== 'win32') {
    return {
      ok: false,
      capturedAt: new Date().toISOString(),
      powerSchemeGuid: null,
      powerSchemeName: null,
      powerTarget: null,
      timeouts: { monitorAcMin: null, standbyAcMin: null, monitorDcMin: null, standbyDcMin: null },
      gameMode: { exists: false, value: null },
      transparency: { exists: false, value: null },
      error: 'Live Windows profile telemetry requires the Windows desktop runtime.',
    };
  }

  const [schemeRes, videoRes, sleepRes, gameModeRes, transpRes] = await Promise.all([
    runCommand('powercfg.exe', ['/getactivescheme'], 8000),
    runCommand('powercfg.exe', ['/q', 'SCHEME_CURRENT', 'SUB_VIDEO', 'VIDEOIDLE'], 8000),
    runCommand('powercfg.exe', ['/q', 'SCHEME_CURRENT', 'SUB_SLEEP', 'STANDBYIDLE'], 8000),
    runCommand('reg.exe', ['query', GAME_MODE_REG_PATH, '/v', GAME_MODE_REG_VALUE], 6000),
    runCommand('reg.exe', ['query', TRANSPARENCY_REG_PATH, '/v', TRANSPARENCY_REG_VALUE], 6000),
  ]);

  const parsedScheme = schemeRes.ok ? parsePowercfgActiveScheme(schemeRes.stdout) : { guid: null, name: null, target: null };
  const video = videoRes.ok ? parsePowercfgTimeoutOutput(videoRes.stdout) : { acMin: null, dcMin: null };
  const sleep = sleepRes.ok ? parsePowercfgTimeoutOutput(sleepRes.stdout) : { acMin: null, dcMin: null };
  const gameMode = parseRegDwordOutput(gameModeRes.stdout, GAME_MODE_REG_VALUE);
  const transparency = parseRegDwordOutput(transpRes.stdout, TRANSPARENCY_REG_VALUE);

  if (parsedScheme.name) {
    lastKnownPowerName = parsedScheme.name;
  }

  return {
    ok: Boolean(parsedScheme.guid || video.acMin !== null || sleep.acMin !== null),
    capturedAt: new Date().toISOString(),
    powerSchemeGuid: parsedScheme.guid,
    powerSchemeName: parsedScheme.name,
    powerTarget: parsedScheme.target,
    timeouts: {
      monitorAcMin: video.acMin,
      standbyAcMin: sleep.acMin,
      monitorDcMin: video.dcMin,
      standbyDcMin: sleep.dcMin,
    },
    gameMode,
    transparency,
    error: schemeRes.ok ? null : schemeRes.stderr || schemeRes.error || 'Could not query active power scheme.',
  };
}

/**
 * Activate a power scheme GUID.
 */
async function activatePowerSchemeGuid(guid, allowDuplicate = true) {
  if (!isValidPowerGuid(guid)) {
    return { ok: false, error: 'Invalid Windows power scheme GUID.' };
  }
  let res = await runCommand('powercfg.exe', ['/setactive', guid], 8000);
  if (!res.ok && allowDuplicate && guid.toLowerCase() !== POWER_PLAN_GUIDS.balanced) {
    const dupRes = await runCommand('powercfg.exe', ['/duplicatescheme', guid], 8000);
    const createdGuid = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(dupRes.stdout || '')?.[1];
    if (createdGuid) {
      res = await runCommand('powercfg.exe', ['/setactive', createdGuid], 8000);
    }
  }
  return {
    ok: res.ok,
    error: res.ok
      ? null
      : res.stderr || res.error || 'Windows could not activate the requested power scheme.',
  };
}

/**
 * Apply a REG_DWORD value.
 */
async function applyRegDword(regPath, valueName, value) {
  const num = value === 0 ? '0' : '1';
  const res = await runCommand(
    'reg.exe',
    ['add', regPath, '/v', valueName, '/t', 'REG_DWORD', '/d', num, '/f'],
    6000
  );
  return {
    ok: res.ok,
    error: res.ok ? null : res.stderr || res.error || `Could not update ${valueName}.`,
  };
}

/**
 * Delete a REG_DWORD value (treats "not found" as success).
 */
async function deleteRegValue(regPath, valueName) {
  const res = await runCommand('reg.exe', ['delete', regPath, '/v', valueName, '/f'], 6000);
  const combined = `${res.stderr || ''} ${res.stdout || ''}`.toLowerCase();
  if (!res.ok && (combined.includes('unable to find') || combined.includes('cannot find'))) {
    return { ok: true, error: null };
  }
  return {
    ok: res.ok,
    error: res.ok ? null : res.stderr || res.error || `Could not remove ${valueName}.`,
  };
}

/**
 * Execute a quick DNS flush.
 */
async function executeQuickFlushDns(source = 'ui') {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'DNS flush requires the Windows desktop app.' };
  }
  const res = await runCommand('ipconfig.exe', ['/flushdns'], 8000);
  return {
    ok: res.ok,
    error: res.ok ? null : res.stderr || res.error || 'Could not flush Windows DNS resolver cache.',
    source,
  };
}

/**
 * Build the profile service. Wraps profile functions with state management.
 */
function createProfileService() {
  let profileOpBusy = false;
  let busyProfileId = null;
  let restoringBaseline = false;

  return {
    /**
     * Get whether a profile operation is busy.
     */
    isBusy() {
      return profileOpBusy;
    },

    /**
     * Get the busy profile ID.
     */
    getBusyProfileId() {
      return busyProfileId;
    },

    /**
     * Get whether baseline is being restored.
     */
    isRestoringBaseline() {
      return restoringBaseline;
    },

    /**
     * Get last known power scheme name.
     */
    getLastKnownPowerName() {
      return lastKnownPowerName;
    },

    /**
     * Set last known power scheme name.
     */
    setLastKnownPowerName(name) {
      lastKnownPowerName = name;
    },

    /**
     * Inspect the current Windows profile system state.
     */
    async inspectProfileSystemState() {
      const state = await inspectProfileSystemStateImpl();
      if (state.powerSchemeName) {
        lastKnownPowerName = state.powerSchemeName;
      }
      return state;
    },

    /**
     * Apply an optimization profile.
     * @param {string} profileId
     * @param {Object|null} requestedLevers
     * @param {string} source - 'ui' or 'tray'
     * @param {Object} deps - { saveProfileTrayState, notifyRenderer, showTrayNotification, rebuildTrayMenu }
     * @returns {Promise<Object>}
     */
    async applyOptimizationProfile(profileId, requestedLevers = null, source = 'ui', deps = {}) {
      if (process.platform !== 'win32') {
        return {
          ok: false,
          status: 'failed',
          profileId: null,
          steps: [],
          error: 'Activity optimization profiles require the Windows desktop app.',
        };
      }
      if (!isValidProfileId(profileId)) {
        return {
          ok: false,
          status: 'failed',
          profileId: null,
          steps: [],
          error: 'Unknown optimization profile ID.',
        };
      }
      if (profileOpBusy) {
        return {
          ok: false,
          busy: true,
          status: 'failed',
          profileId: null,
          steps: [],
          error: 'Another profile switch or baseline restore is already in progress.',
        };
      }

      profileOpBusy = true;
      busyProfileId = profileId;
      if (deps.rebuildTrayMenu) deps.rebuildTrayMenu();

      try {
        const persisted = deps.loadProfileTrayState ? deps.loadProfileTrayState() : {};
        const levers = sanitizeProfileLevers(
          profileId,
          requestedLevers || (persisted.customLevers && persisted.customLevers[profileId])
        );

        const nextCustomLevers = {
          ...(persisted.customLevers || {}),
          [profileId]: levers,
        };

        // Capture baseline once before first profile change
        let baseline = persisted.baseline || null;
        if (!baseline) {
          const liveBefore = await inspectProfileSystemState();
          if (liveBefore.ok) {
            baseline = liveBefore;
          }
        }

        const steps = [];
        let persistentApplied = 0;
        const markPersistentApplied = () => { persistentApplied += 1; };

        // 1. Windows Power Plan
        if (levers.powerPlan.enabled) {
          const targetGuid = POWER_PLAN_GUIDS[levers.powerPlan.target];
          const planLabel =
            levers.powerPlan.target === 'high-performance'
              ? 'High Performance'
              : levers.powerPlan.target === 'power-saver'
                ? 'Power Saver'
                : 'Balanced';
          const powerRes = await activatePowerSchemeGuid(targetGuid, true);
          const applied = powerRes.ok;
          if (applied) markPersistentApplied();
          steps.push({
            lever: 'powerPlan',
            label: 'Windows Power Plan',
            status: applied ? 'applied' : 'failed',
            detail: applied ? `Activated ${planLabel} scheme.` : powerRes.error,
            reversible: true,
          });
        } else {
          steps.push({
            lever: 'powerPlan',
            label: 'Windows Power Plan',
            status: 'skipped',
            detail: 'Disabled in profile customization.',
            reversible: true,
          });
        }

        // 2. Display & Sleep Timeouts (per-command steps)
        const fmtMin = (m) => (m === 0 ? 'Never' : `${m}m`);
        if (levers.displaySleep.enabled) {
          const cmds = [
            { setting: 'monitor-timeout-ac', label: 'Display Timeout (AC)', mins: levers.displaySleep.monitorAcMin },
            { setting: 'standby-timeout-ac', label: 'Sleep Timeout (AC)', mins: levers.displaySleep.standbyAcMin },
            { setting: 'monitor-timeout-dc', label: 'Display Timeout (DC)', mins: levers.displaySleep.monitorDcMin },
            { setting: 'standby-timeout-dc', label: 'Sleep Timeout (DC)', mins: levers.displaySleep.standbyDcMin },
          ];
          for (const { setting, label, mins } of cmds) {
            const res = await runCommand('powercfg.exe', ['/change', setting, String(mins)], 8000);
            const applied = res.ok;
            if (applied) markPersistentApplied();
            steps.push({
              lever: 'displaySleep',
              label,
              status: applied ? 'applied' : 'failed',
              detail: applied ? `Set ${label} to ${fmtMin(mins)}.` : res.stderr || res.error || `Failed to set ${label}.`,
              reversible: true,
            });
          }
        } else {
          steps.push({
            lever: 'displaySleep',
            label: 'Display & Sleep Timeouts',
            status: 'skipped',
            detail: 'Disabled in profile customization.',
            reversible: true,
          });
        }

        // 3. Windows Game Mode
        if (levers.gameMode.enabled) {
          const gmRes = await applyRegDword(GAME_MODE_REG_PATH, GAME_MODE_REG_VALUE, levers.gameMode.value ? 1 : 0);
          const gmApplied = gmRes.ok;
          if (gmApplied) markPersistentApplied();
          steps.push({
            lever: 'gameMode',
            label: 'Windows Game Mode',
            status: gmApplied ? 'applied' : 'failed',
            detail: gmRes.ok
              ? `Game Mode ${levers.gameMode.value ? 'enabled' : 'disabled'} in HKCU.`
              : gmRes.error,
            reversible: true,
          });
        } else {
          steps.push({
            lever: 'gameMode',
            label: 'Windows Game Mode',
            status: 'skipped',
            detail: 'Disabled in profile customization.',
            reversible: true,
          });
        }

        // 4. Visual Transparency Effects
        if (levers.transparency.enabled) {
          const trRes = await applyRegDword(TRANSPARENCY_REG_PATH, TRANSPARENCY_REG_VALUE, levers.transparency.value ? 1 : 0);
          const trApplied = trRes.ok;
          if (trApplied) markPersistentApplied();
          steps.push({
            lever: 'transparency',
            label: 'Visual Transparency',
            status: trApplied ? 'applied' : 'failed',
            detail: trRes.ok
              ? `Transparency effects ${levers.transparency.value ? 'enabled' : 'disabled'}.`
              : trRes.error,
            reversible: true,
          });
        } else {
          steps.push({
            lever: 'transparency',
            label: 'Visual Transparency',
            status: 'skipped',
            detail: 'Disabled in profile customization.',
            reversible: true,
          });
        }

        // 5. DNS flush (one-shot, doesn't count as persistent)
        if (levers.flushDns.enabled) {
          const dnsRes = await executeQuickFlushDns(source);
          steps.push({
            lever: 'flushDns',
            label: 'DNS Resolver Cache Flush',
            status: dnsRes.ok ? 'applied' : 'failed',
            detail: dnsRes.ok ? 'Windows DNS resolver cache flushed (one-shot).' : dnsRes.error,
            reversible: false,
          });
        } else {
          steps.push({
            lever: 'flushDns',
            label: 'DNS Resolver Cache Flush',
            status: 'skipped',
            detail: 'Not enabled for this profile.',
            reversible: false,
          });
        }

        const summary = evaluateProfileApplyOutcome(steps);
        const currentState = await inspectProfileSystemState();

        const nextActiveProfileId = persistentApplied > 0 ? profileId : (persisted.activeProfileId || null);
        const nextState = {
          ...persisted,
          activeProfileId: nextActiveProfileId,
          customLevers: nextCustomLevers,
          baseline: persistentApplied > 0 ? baseline : persisted.baseline || null,
        };

        const saveResult = deps.saveProfileTrayState
          ? deps.saveProfileTrayState(nextState)
          : { ok: true };
        if (!saveResult.ok) {
          return {
            ok: false,
            status: 'failed',
            profileId,
            profileTitle: PROFILE_META[profileId].title,
            appliedCount: summary.appliedCount,
            failedCount: summary.failedCount,
            skippedCount: summary.skippedCount,
            steps,
            currentState,
            baseline: persisted.baseline || null,
            activeProfileId: persisted.activeProfileId || null,
            customLevers: nextCustomLevers,
            source,
            error: saveResult.error || 'Failed to persist profile state.',
          };
        }

        const payload = {
          ok: summary.ok,
          status: summary.status,
          profileId,
          profileTitle: PROFILE_META[profileId].title,
          appliedCount: summary.appliedCount,
          failedCount: summary.failedCount,
          skippedCount: summary.skippedCount,
          steps,
          currentState,
          baseline: nextState.baseline,
          activeProfileId: nextState.activeProfileId,
          customLevers: nextState.customLevers,
          source,
          error:
            summary.status === 'failed'
              ? 'None of the enabled Windows levers could be applied.'
              : summary.status === 'partial'
                ? `${summary.appliedCount} levers applied, ${summary.failedCount} failed.`
                : summary.status === 'noop'
                  ? 'All optimization levers are toggled off for this profile.'
                  : null,
        };

        if (deps.notifyRenderer) {
          deps.notifyRenderer('corepulse:profile-state-changed', {
            source,
            kind: 'profile-applied',
            result: payload,
          });
        }

        if (source === 'tray' && deps.showTrayNotification) {
          const title =
            summary.status === 'applied'
              ? `${PROFILE_META[profileId].title} Active`
              : summary.status === 'partial'
                ? `${PROFILE_META[profileId].title} Partially Applied`
                : `Could not apply ${PROFILE_META[profileId].title}`;
          const body =
            summary.status === 'applied'
              ? `${summary.appliedCount} Windows optimization levers applied.`
              : payload.error || 'Check CorePulse Profiles for per-lever details.';
          deps.showTrayNotification(title, body);
        }

        if (deps.rebuildTrayMenu) deps.rebuildTrayMenu();

        return payload;
      } finally {
        profileOpBusy = false;
        busyProfileId = null;
        if (deps.rebuildTrayMenu) deps.rebuildTrayMenu();
      }
    },

    /**
     * Restore the original Windows baseline.
     * @param {string} source - 'ui' or 'tray'
     * @param {Object} deps - { loadProfileTrayState, saveProfileTrayState, notifyRenderer, showTrayNotification, rebuildTrayMenu }
     * @returns {Promise<Object>}
     */
    async restoreProfileBaseline(source = 'ui', deps = {}) {
      if (process.platform !== 'win32') {
        return {
          ok: false,
          status: 'failed',
          steps: [],
          error: 'Baseline restore requires the Windows desktop app.',
        };
      }
      if (profileOpBusy) {
        return {
          ok: false,
          busy: true,
          status: 'failed',
          steps: [],
          error: 'Another profile switch or baseline restore is already in progress.',
        };
      }

      const persisted = deps.loadProfileTrayState ? deps.loadProfileTrayState() : {};
      if (!persisted.baseline) {
        return {
          ok: false,
          status: 'noop',
          steps: [],
          error: 'No pre-profile Windows baseline is currently stored.',
        };
      }

      profileOpBusy = true;
      restoringBaseline = true;
      if (deps.rebuildTrayMenu) deps.rebuildTrayMenu();

      try {
        const ops = planBaselineRestoreSteps(persisted.baseline);
        const steps = [];

        for (const op of ops) {
          if (op.kind === 'power-guid') {
            const res = await activatePowerSchemeGuid(op.guid, false);
            steps.push({
              lever: op.lever,
              label: op.label,
              status: res.ok ? 'applied' : 'failed',
              detail: res.ok ? `Restored ${op.name}.` : res.error,
              reversible: true,
            });
          } else if (op.kind === 'power-timeout') {
            const res = await runCommand('powercfg.exe', ['/change', op.setting, String(op.minutes)], 8000);
            steps.push({
              lever: op.lever,
              label: op.label,
              status: res.ok ? 'applied' : 'failed',
              detail: res.ok
                ? `Restored to ${op.minutes === 0 ? 'Never' : op.minutes + 'm'}`
                : res.stderr || res.error || `Could not restore ${op.setting}.`,
              reversible: true,
            });
          } else if (op.kind === 'reg-dword-set') {
            const res = await applyRegDword(op.regPath, op.valueName, op.value);
            steps.push({
              lever: op.lever,
              label: op.label,
              status: res.ok ? 'applied' : 'failed',
              detail: res.ok ? `Restored to ${op.value === 1 ? 'On' : 'Off'}.` : res.error,
              reversible: true,
            });
          } else if (op.kind === 'reg-dword-delete') {
            const res = await deleteRegValue(op.regPath, op.valueName);
            steps.push({
              lever: op.lever,
              label: op.label,
              status: res.ok ? 'applied' : 'failed',
              detail: res.ok ? 'Restored to original Windows default (key removed).' : res.error,
              reversible: true,
            });
          }
        }

        const summary = evaluateProfileApplyOutcome(steps);
        const currentState = await inspectProfileSystemState();

        const nextState = {
          ...persisted,
          activeProfileId: summary.ok ? null : persisted.activeProfileId,
          baseline: summary.ok ? null : persisted.baseline,
        };

        const saveResult = deps.saveProfileTrayState
          ? deps.saveProfileTrayState(nextState)
          : { ok: true };
        if (!saveResult.ok) {
          return {
            ok: false,
            status: 'failed',
            profileId,
            profileTitle: PROFILE_META[profileId].title,
            appliedCount: summary.appliedCount,
            failedCount: summary.failedCount,
            skippedCount: summary.skippedCount,
            steps,
            currentState,
            baseline: persisted.baseline || null,
            activeProfileId: persisted.activeProfileId || null,
            customLevers: nextCustomLevers,
            source,
            error: saveResult.error || 'Failed to persist profile state.',
          };
        }

        const payload = {
          ok: summary.ok,
          status: summary.status,
          appliedCount: summary.appliedCount,
          failedCount: summary.failedCount,
          skippedCount: summary.skippedCount,
          steps,
          currentState,
          baseline: nextState.baseline,
          activeProfileId: nextState.activeProfileId,
          source,
          error: summary.ok
            ? null
            : summary.status === 'partial'
              ? `Partially restored baseline (${summary.appliedCount} restored, ${summary.failedCount} failed).`
              : 'Could not restore original Windows baseline.',
        };

        if (deps.notifyRenderer) {
          deps.notifyRenderer('corepulse:profile-state-changed', {
            source,
            kind: 'baseline-restored',
            result: payload,
          });
        }

        if (source === 'tray' && deps.showTrayNotification) {
          deps.showTrayNotification(
            summary.ok ? 'Windows Baseline Restored' : 'Baseline Restore Incomplete',
            summary.ok
              ? `Restored ${summary.appliedCount} original Windows settings.`
              : payload.error || 'Open CorePulse to review restore details.'
          );
        }

        if (deps.rebuildTrayMenu) deps.rebuildTrayMenu();

        return payload;
      } finally {
        profileOpBusy = false;
        restoringBaseline = false;
        if (deps.rebuildTrayMenu) deps.rebuildTrayMenu();
      }
    },

    /**
     * Quick DNS flush wrapper.
     */
    async flushDns(source = 'ui') {
      return executeQuickFlushDns(source);
    },

    /**
     * Get power plan GUIDs map.
     */
    getPowerPlanGuids() {
      return { ...POWER_PLAN_GUIDS };
    },

    /**
     * Get profile metadata.
     */
    getProfileMeta() {
      return { ...PROFILE_META };
    },

    /**
     * Get default profile levers.
     */
    getDefaultProfileLevers() {
      return { ...DEFAULT_PROFILE_LEVERS };
    },
  };
}

module.exports = {
  createProfileService,
};
