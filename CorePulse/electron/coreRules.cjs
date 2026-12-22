'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Protected Windows & CorePulse process names (lowercased, without .exe).
 */
const PROTECTED_PROCESS_NAMES = new Set([
  'system',
  'idle',
  'registry',
  'smss',
  'csrss',
  'wininit',
  'services',
  'lsass',
  'winlogon',
  'svchost',
  'dwm',
  'explorer',
  'msmpeng',
  'securityhealthservice',
  'sihost',
  'shellexperiencehost',
  'startmenuexperiencehost',
  'ctfmon',
  'searchhost',
  'textinputhost',
  'taskmgr',
  'corepulse smart performance',
  'electron',
]);

/**
 * Active unimplemented placeholder module IDs (empty now that all 6 placeholders were removed).
 */
const UNSCANNED_MODULE_IDS = new Set();

/**
 * All 7 implemented diagnostic module IDs grouped by their category.
 */
const MODULE_CATEGORY_MAP = {
  performance: [
    'accumulated-junk',
    'usability-issues',
    'windows-settings',
    'system-errors',
    'registry-errors',
  ],
  internet: ['browser-bottlenecks'],
  protection: ['defender-firewall'],
};

function normalizeProcessName(rawName) {
  return String(rawName || '')
    .trim()
    .toLowerCase()
    .replace(/\.exe$/i, '');
}

function isProtectedProcess(rawName, pid) {
  const numericPid = Number(pid);
  if (!Number.isInteger(numericPid) || numericPid <= 4) return true;
  const normalized = normalizeProcessName(rawName);
  if (!normalized) return true;
  return PROTECTED_PROCESS_NAMES.has(normalized);
}

/**
 * Expand Windows-style %ENV_VAR% tokens using case-insensitive lookup.
 */
function expandWindowsEnvVars(input, env = process.env) {
  const source = String(input || '');
  if (!source.includes('%')) return source;

  const lookup = new Map();
  for (const [k, v] of Object.entries(env || {})) {
    if (typeof v === 'string') {
      lookup.set(k.toLowerCase(), v);
    }
  }

  return source.replace(/%([^%\r\n]+)%/g, (match, varName) => {
    const found = lookup.get(String(varName).toLowerCase());
    return found !== undefined ? found : match;
  });
}

/**
 * Parse a Windows HKCU Run command string without truncating unquoted paths with spaces.
 */
function resolveRunCommandExecutable(rawCommand, options = {}) {
  const env = options.env || process.env;
  const fileExists = typeof options.fileExists === 'function' ? options.fileExists : () => false;

  const trimmed = String(rawCommand || '').trim();
  if (!trimmed) {
    return {
      raw: trimmed,
      resolvedPath: null,
      isLocalDrivePath: false,
      exists: false,
      isOrphaned: false,
    };
  }

  if (trimmed.startsWith('"')) {
    const closingQuote = trimmed.indexOf('"', 1);
    if (closingQuote > 1) {
      const candidate = expandWindowsEnvVars(trimmed.slice(1, closingQuote).trim(), env);
      const isLocalDrivePath = /^[A-Za-z]:\\/.test(candidate);
      if (!isLocalDrivePath) {
        return {
          raw: trimmed,
          resolvedPath: candidate,
          isLocalDrivePath: false,
          exists: false,
          isOrphaned: false,
        };
      }
      const exists = Boolean(fileExists(candidate));
      return {
        raw: trimmed,
        resolvedPath: candidate,
        isLocalDrivePath: true,
        exists,
        isOrphaned: !exists,
      };
    }
  }

  const expanded = expandWindowsEnvVars(trimmed, env).trim();
  if (!/^[A-Za-z]:\\/.test(expanded)) {
    return {
      raw: trimmed,
      resolvedPath: expanded,
      isLocalDrivePath: false,
      exists: false,
      isOrphaned: false,
    };
  }

  if (fileExists(expanded)) {
    return {
      raw: trimmed,
      resolvedPath: expanded,
      isLocalDrivePath: true,
      exists: true,
      isOrphaned: false,
    };
  }

  const tokens = expanded.split(/\s+/);
  let bestCandidate = expanded;
  for (let i = 1; i <= tokens.length; i += 1) {
    const prefix = tokens.slice(0, i).join(' ');
    if (/\.(exe|bat|cmd|com|msc|vbs|ps1|lnk)$/i.test(prefix)) {
      bestCandidate = prefix;
    }
    if (fileExists(prefix)) {
      return {
        raw: trimmed,
        resolvedPath: prefix,
        isLocalDrivePath: true,
        exists: true,
        isOrphaned: false,
      };
    }
  }

  const switchMatch = /^(.+?)\s+[-/]/.exec(expanded);
  if (switchMatch && switchMatch[1]) {
    const beforeSwitch = switchMatch[1].trim();
    if (fileExists(beforeSwitch)) {
      return {
        raw: trimmed,
        resolvedPath: beforeSwitch,
        isLocalDrivePath: true,
        exists: true,
        isOrphaned: false,
      };
    }
    if (!/\.(exe|bat|cmd|com|msc|vbs|ps1|lnk)$/i.test(bestCandidate)) {
      bestCandidate = beforeSwitch;
    }
  }

  return {
    raw: trimmed,
    resolvedPath: bestCandidate,
    isLocalDrivePath: true,
    exists: false,
    isOrphaned: true,
  };
}

/**
 * Compute system CPU percentage from two explicit os.cpus() snapshots.
 */
function computeSystemCpuPercent(snapA, snapB) {
  if (!Array.isArray(snapA) || !Array.isArray(snapB) || snapA.length === 0 || snapB.length === 0) {
    return null;
  }

  let idleDelta = 0;
  let totalDelta = 0;
  const len = Math.min(snapA.length, snapB.length);

  for (let i = 0; i < len; i += 1) {
    const p = snapA[i]?.times;
    const n = snapB[i]?.times;
    if (!p || !n) continue;
    const pTotal = p.user + p.nice + p.sys + p.idle + p.irq;
    const nTotal = n.user + n.nice + n.sys + n.idle + n.irq;
    const dTotal = nTotal - pTotal;
    const dIdle = n.idle - p.idle;
    if (dTotal < 0 || dIdle < 0) continue;
    idleDelta += dIdle;
    totalDelta += dTotal;
  }

  if (totalDelta <= 0) return null;
  return Math.max(0, Math.min(100, Math.round(((totalDelta - idleDelta) / totalDelta) * 100)));
}

/**
 * Compute real per-process CPU % from two TotalProcessorTime (seconds) readings.
 */
function computeProcessCpuPercent(prevCpuSeconds, nextCpuSeconds, elapsedSeconds, cpuCores) {
  if (
    typeof prevCpuSeconds !== 'number' ||
    typeof nextCpuSeconds !== 'number' ||
    typeof elapsedSeconds !== 'number' ||
    !Number.isFinite(prevCpuSeconds) ||
    !Number.isFinite(nextCpuSeconds) ||
    !Number.isFinite(elapsedSeconds) ||
    elapsedSeconds <= 0.05
  ) {
    return null;
  }
  const deltaCpu = nextCpuSeconds - prevCpuSeconds;
  if (deltaCpu < 0) return null;
  const cores = Math.max(1, Number(cpuCores) || 1);
  const pct = (deltaCpu / (elapsedSeconds * cores)) * 100;
  return Number(Math.max(0, Math.min(100, pct)).toFixed(1));
}

/**
 * Strict repair outcome evaluator.
 * Item 2 fix: file-cleanup is fully fixed ONLY when removedFiles > 0 AND skippedFiles === 0.
 * If some files deleted while others remained locked/skipped, return fixed: false, partial: true.
 */
function evaluateRepairOutcome(kind, metrics = {}) {
  switch (kind) {
    case 'file-cleanup': {
      const removedFiles = Number(metrics.removedFiles || 0);
      const alreadyGoneFiles = Number(metrics.alreadyGoneFiles || 0);
      const skippedFiles = Number(metrics.skippedFiles || 0);
      if (removedFiles > 0 && skippedFiles === 0) {
        return { fixed: true, partial: false, reason: 'cleaned' };
      }
      if (removedFiles === 0 && alreadyGoneFiles > 0 && skippedFiles === 0) {
        return { fixed: true, partial: false, reason: 'already-cleaned' };
      }
      if (removedFiles > 0 && skippedFiles > 0) {
        return { fixed: false, partial: true, reason: 'partially-cleaned' };
      }
      return { fixed: false, partial: false, reason: 'no-files-removed' };
    }
    case 'broken-shortcuts': {
      const eligibleChecked = Number(metrics.eligibleChecked || 0);
      const removedCount = Number(metrics.removedCount || 0);
      const noLongerBrokenCount = Number(metrics.noLongerBrokenCount || 0);
      const failedDeletes = Number(metrics.failedDeletes || 0);
      const fixed =
        eligibleChecked > 0 &&
        failedDeletes === 0 &&
        (removedCount > 0 || noLongerBrokenCount > 0);
      return {
        fixed,
        partial: !fixed && removedCount > 0,
        reason: fixed
          ? 'shortcuts-resolved'
          : eligibleChecked === 0
            ? 'no-verified-shortcuts'
            : failedDeletes > 0
              ? 'delete-failed'
              : 'nothing-removed',
      };
    }
    case 'invalid-run-keys': {
      const targetCount = Number(metrics.targetCount || 0);
      const verifiedAbsentCount = Number(metrics.verifiedAbsentCount || 0);
      const readFailures = Number(metrics.readFailures || 0);
      const fixed =
        targetCount > 0 && verifiedAbsentCount === targetCount && readFailures === 0;
      const partial = !fixed && (verifiedAbsentCount > 0 || readFailures > 0);
      return {
        fixed,
        partial,
        reason: fixed
          ? 'keys-removed-and-verified'
          : targetCount === 0
            ? 'no-verified-keys'
            : 'verification-incomplete',
      };
    }
    case 'recycle-bin': {
      const emptySucceeded = Boolean(metrics.emptySucceeded);
      return {
        fixed: emptySucceeded,
        partial: false,
        reason: emptySucceeded ? 'recycle-bin-emptied' : 'recycle-bin-failed',
      };
    }
    case 'defender-update': {
      const updated = Boolean(metrics.updated);
      return {
        fixed: updated,
        partial: false,
        reason: updated ? 'definitions-updated' : 'update-failed',
      };
    }
    default:
      return { fixed: false, partial: false, reason: 'manual-only' };
  }
}

/**
 * Item 3 fix: Strict evaluator for Disk Analyzer clean-disk-target outcomes.
 * For 'all', a failed Recycle Bin empty or locked/skipped temp files MUST NOT return ok: true.
 */
function evaluateDiskCleanOutcome(targetId, metrics = {}) {
  const removedFiles = Number(metrics.removedFiles || 0);
  const alreadyGoneFiles = Number(metrics.alreadyGoneFiles || 0);
  const skippedFiles = Number(metrics.skippedFiles || 0);
  const recycleRequested = Boolean(metrics.recycleRequested);
  const recycleEmptied = Boolean(metrics.recycleEmptied);

  if (targetId === 'f-temp-recycle') {
    return recycleEmptied
      ? { ok: true, partial: false, error: null }
      : { ok: false, partial: false, error: 'Could not empty Windows Recycle Bin.' };
  }

  if (targetId === 'all') {
    if (recycleRequested && !recycleEmptied) {
      return {
        ok: false,
        partial: removedFiles > 0,
        error:
          removedFiles > 0
            ? 'Some temporary files were removed, but emptying Windows Recycle Bin failed.'
            : 'Could not empty Windows Recycle Bin and no temporary files were removed.',
      };
    }
    if (skippedFiles > 0) {
      return {
        ok: false,
        partial: removedFiles > 0 || recycleEmptied,
        error: `Partially cleaned: ${removedFiles} items removed, ${skippedFiles} locked or skipped.`,
      };
    }
    if (removedFiles === 0 && alreadyGoneFiles === 0 && !(recycleRequested && recycleEmptied)) {
      return {
        ok: false,
        partial: false,
        error: 'No enumerated files could be deleted (files may be locked or already cleaned).',
      };
    }
    return { ok: true, partial: false, error: null };
  }

  // Single folder target (f-temp-win, f-temp-shader)
  if ((removedFiles > 0 || alreadyGoneFiles > 0) && skippedFiles === 0) {
    return { ok: true, partial: false, error: null };
  }
  if (removedFiles > 0 && skippedFiles > 0) {
    return {
      ok: false,
      partial: true,
      error: `Partially cleaned: ${removedFiles} files removed, ${skippedFiles} locked or skipped.`,
    };
  }
  return {
    ok: false,
    partial: false,
    error: 'No enumerated files could be deleted (files may be locked by running apps or already cleaned).',
  };
}

/**
 * Evaluate live Windows Recycle Bin clear output.
 * Requires Clear-RecycleBin to have actually executed and succeeded AND afterCount === 0.
 */
function evaluateRecycleBinResult(parsed) {
  if (!parsed || typeof parsed !== 'object') {
    return {
      emptied: false,
      freedBytes: 0,
      removedCount: 0,
      error: 'Unreadable response while emptying Windows Recycle Bin.',
    };
  }
  const clearExecuted = Boolean(parsed.clearExecuted);
  const clearSucceeded = Boolean(parsed.clearSucceeded);
  const afterCount = Number(parsed.afterCount);
  const emptied =
    clearExecuted && clearSucceeded && Number.isFinite(afterCount) && afterCount === 0;
  return {
    emptied,
    freedBytes: emptied ? Math.max(0, Number(parsed.beforeBytes || 0)) : 0,
    removedCount: emptied ? Math.max(0, Number(parsed.beforeCount || 0)) : 0,
    error: emptied
      ? null
      : parsed.error || 'Windows Recycle Bin could not be verified as emptied.',
  };
}

/**
 * Summarize a diagnostic category honestly.
 */
function evaluateCategorySummary(modules) {
  const list = Array.isArray(modules) ? modules : [];
  let unresolvedFindings = 0;
  let scannedCount = 0;
  let notScannedCount = 0;
  let unavailableCount = 0;

  for (const mod of list) {
    const status = mod.checkStatus || (UNSCANNED_MODULE_IDS.has(mod.id) ? 'not-scanned' : 'scanned');
    if (status === 'scanned') scannedCount += 1;
    else if (status === 'unavailable') unavailableCount += 1;
    else notScannedCount += 1;

    const findings = Array.isArray(mod.findings) ? mod.findings : [];
    unresolvedFindings += findings.filter((f) => !f.resolved).length;
  }

  let status = 'partial';
  if (unresolvedFindings > 0) {
    status = 'attention';
  } else if (list.length > 0 && scannedCount === list.length && notScannedCount === 0 && unavailableCount === 0) {
    status = 'all-clear';
  } else if (unavailableCount > 0 && scannedCount === 0) {
    status = 'unavailable';
  } else if (notScannedCount === list.length) {
    status = 'not-scanned';
  } else {
    status = 'partial';
  }

  return {
    status,
    unresolvedFindings,
    scannedCount,
    notScannedCount,
    unavailableCount,
    totalModules: list.length,
    isAllClear: status === 'all-clear',
  };
}

/**
 * Escape XML characters for Windows Task Scheduler XML definitions.
 */
function escapeXml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const DAY_TO_XML_TAG = {
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
  Sun: 'Sunday',
};

const XML_TAG_TO_DAY = {
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
  Saturday: 'Sat',
  Sunday: 'Sun',
};

/**
 * Build valid Windows Task Scheduler XML supporting frequency, time, AC-power constraint,
 * and optional HighestAvailable RunLevel when registered by an elevated Administrator.
 */
function buildTaskSchedulerXml(schedule, execPath, options = {}) {
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(schedule?.time24 || ''));
  const hours = timeMatch ? timeMatch[1] : '14';
  const minutes = timeMatch ? timeMatch[2] : '55';
  const startBoundary = `2026-01-01T${hours}:${minutes}:00`;
  const freq = schedule?.frequency === 'daily' || schedule?.frequency === 'monthly' ? schedule.frequency : 'weekly';
  const pluggedInOnly = Boolean(schedule?.pluggedInOnly);
  const runHighest = Boolean(options?.runHighest);

  let scheduleBlock = '';
  if (freq === 'daily') {
    scheduleBlock = `      <ScheduleByDay>
        <DaysInterval>1</DaysInterval>
      </ScheduleByDay>`;
  } else if (freq === 'monthly') {
    const dom = Math.max(1, Math.min(28, Number.parseInt(String(schedule?.dayOfMonth || 1), 10) || 1));
    scheduleBlock = `      <ScheduleByMonth>
        <DaysOfMonth>
          <Day>${dom}</Day>
        </DaysOfMonth>
        <Months>
          <January /><February /><March /><April /><May /><June />
          <July /><August /><September /><October /><November /><December />
        </Months>
      </ScheduleByMonth>`;
  } else {
    const dayTag = DAY_TO_XML_TAG[schedule?.dayOfWeek] || 'Wednesday';
    scheduleBlock = `      <ScheduleByWeek>
        <DaysOfWeek>
          <${dayTag} />
        </DaysOfWeek>
        <WeeksInterval>1</WeeksInterval>
      </ScheduleByWeek>`;
  }

  const principalsBlock = runHighest
    ? `  <Principals>
    <Principal id="Author">
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
`
    : '';

  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>CorePulse Smart Performance Scheduled Diagnostic Scan</Description>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>${startBoundary}</StartBoundary>
      <Enabled>true</Enabled>
${scheduleBlock}
    </CalendarTrigger>
  </Triggers>
${principalsBlock}  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>${pluggedInOnly ? 'true' : 'false'}</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>${pluggedInOnly ? 'true' : 'false'}</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>false</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <ExecutionTimeLimit>PT1H</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${escapeXml(execPath)}</Command>
      <Arguments>--scheduled-scan</Arguments>
    </Exec>
  </Actions>
</Task>`;
}

/**
 * Item 4 fix: Parse Windows Task Scheduler XML output from `schtasks /Query /XML`.
 * If <DisallowStartIfOnBatteries> is omitted, default pluggedInOnly to false (do NOT
 * fabricate an AC-only restriction that was never declared in the task XML).
 */
function parseTaskSchedulerXml(xmlText) {
  const xml = String(xmlText || '');
  if (!xml.includes('<Task')) return null;

  const startMatch = /<StartBoundary>[^<]*T(\d{2}:\d{2}):\d{2}/.exec(xml);
  const time24 = startMatch ? startMatch[1] : '14:55';

  let frequency = 'weekly';
  let dayOfWeek = 'Wed';
  let dayOfMonth = 1;

  if (/<ScheduleByDay>/.test(xml)) {
    frequency = 'daily';
  } else if (/<ScheduleByMonth>/.test(xml)) {
    frequency = 'monthly';
    const domMatch = /<Day>(\d{1,2})<\/Day>/.exec(xml);
    if (domMatch) {
      dayOfMonth = Math.max(1, Math.min(28, Number.parseInt(domMatch[1], 10) || 1));
    }
  } else {
    frequency = 'weekly';
    for (const [xmlTag, shortDay] of Object.entries(XML_TAG_TO_DAY)) {
      if (new RegExp(`<${xmlTag}\\s*/>`).test(xml)) {
        dayOfWeek = shortDay;
        break;
      }
    }
  }

  const batteryMatch = /<DisallowStartIfOnBatteries>(true|false)<\/DisallowStartIfOnBatteries>/i.exec(xml);
  const pluggedInOnly = batteryMatch ? batteryMatch[1].toLowerCase() === 'true' : false;
  const enabledMatch = /<Settings>[\s\S]*?<Enabled>(true|false)<\/Enabled>/i.exec(xml);
  const enabled = enabledMatch ? enabledMatch[1].toLowerCase() === 'true' : true;

  return {
    enabled,
    frequency,
    dayOfWeek,
    dayOfMonth,
    time24,
    pluggedInOnly,
  };
}

/**
 * Resolve whether a headless scheduled scan must enforce AC-only power gating.
 * Fails closed: if Task Scheduler XML cannot be read or parsed, require verified AC Online power.
 */
function resolveHeadlessPowerRequirement(taskState) {
  if (!taskState || taskState.exists !== true || !taskState.schedule) {
    return {
      requireAcPower: true,
      scheduleReadable: false,
      reason: 'schedule-unreadable-fail-closed',
    };
  }
  return {
    requireAcPower: Boolean(taskState.schedule.pluggedInOnly),
    scheduleReadable: true,
    reason: taskState.schedule.pluggedInOnly ? 'schedule-requires-ac' : 'schedule-allows-battery',
  };
}

/**
 * Item 4 fix: Fail-closed AC-power gate for headless scheduled scans.
 * When pluggedInOnly is true, allow ONLY when PowerLineStatus explicitly returned 'Online'.
 */
function shouldRunOnCurrentPower(pluggedInOnly, powerQueryResult) {
  if (!pluggedInOnly) {
    return { allow: true, status: 'allowed', reason: 'ac-not-required' };
  }
  if (!powerQueryResult || powerQueryResult.ok !== true) {
    return {
      allow: false,
      status: 'skipped-power-unknown',
      reason: 'power-query-failed',
    };
  }
  const normalized = String(powerQueryResult.stdout || '').trim().toLowerCase();
  if (normalized === 'online') {
    return { allow: true, status: 'allowed', reason: 'ac-online' };
  }
  if (normalized === 'offline') {
    return {
      allow: false,
      status: 'skipped-on-battery',
      reason: 'battery-offline',
    };
  }
  return {
    allow: false,
    status: 'skipped-power-unknown',
    reason: 'power-status-unverified',
  };
}

/**
 * Pure schedule transition helper so failed create/delete preserves previous state.
 */
function applyScheduleTransition(prevSchedule, requestedSchedule, ipcResult) {
  if (ipcResult && ipcResult.ok === true) {
    return {
      accepted: true,
      schedule: { ...requestedSchedule },
      error: null,
    };
  }
  return {
    accepted: false,
    schedule: { ...prevSchedule },
    error: (ipcResult && ipcResult.error) || 'Failed to update Windows Task Scheduler.',
  };
}

/**
 * Build standard Windows 10/11 StartupApproved\Run 12-byte REG_BINARY payload.
 */
function buildStartupApprovedBytes(enabled, nowMs = Date.now()) {
  const buf = Buffer.alloc(12, 0);
  buf[0] = enabled ? 0x02 : 0x03;
  if (!enabled) {
    const EPOCH_DIFF_MS = 11644473600000n;
    const fileTime = (BigInt(Math.max(0, Math.floor(nowMs))) + EPOCH_DIFF_MS) * 10000n;
    buf.writeBigUInt64LE(fileTime, 4);
  }
  return buf;
}

/**
 * Interpret StartupApproved\Run binary bytes.
 */
function isStartupApprovedEnabled(bytes) {
  if (!bytes || bytes.length === 0) return true;
  const first = Number(bytes[0]);
  if (!Number.isFinite(first)) return true;
  return first % 2 === 0;
}

/**
 * Strict navigation allowlist for Electron webContents.
 */
function isAllowedNavigationUrl(targetUrl, options = {}) {
  const raw = String(targetUrl || '').trim();
  if (!raw) return false;

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }

  if (options.devServerUrl) {
    try {
      const devUrl = new URL(options.devServerUrl);
      if (parsed.origin === devUrl.origin) {
        return true;
      }
    } catch {
      // Ignore malformed devServerUrl
    }
  }

  if (parsed.protocol === 'file:' && options.indexHtmlPath) {
    try {
      const expected = path.resolve(options.indexHtmlPath).toLowerCase();
      let targetPath = decodeURIComponent(parsed.pathname);
      if (/^\/[A-Za-z]:/.test(targetPath)) {
        targetPath = targetPath.slice(1);
      }
      const resolvedTarget = path.resolve(targetPath).toLowerCase();
      return resolvedTarget === expected;
    } catch {
      return false;
    }
  }

  return false;
}

function normalizePathForCompare(targetPath, pathApi, platform) {
  const resolved = pathApi.resolve(targetPath);
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isSameNormalizedPath(a, b, pathApi, platform) {
  return normalizePathForCompare(a, pathApi, platform) === normalizePathForCompare(b, pathApi, platform);
}

function isSegmentNameMatch(realBase, segment, platform) {
  const same =
    platform === 'win32'
      ? realBase.toLowerCase() === segment.toLowerCase()
      : realBase === segment;
  if (same) return true;
  // On Windows, allow legitimate 8.3 short-path expansion (e.g., ADMINI~1 -> Administrator)
  // only when the parent directory continuity check already succeeded.
  if (platform === 'win32' && segment.includes('~')) return true;
  return false;
}

/**
 * Lexical containment check (does not inspect filesystem reparse points).
 */
function isPathInsideRoot(candidatePath, rootDir, options = {}) {
  if (!candidatePath || !rootDir) return false;
  const pathApi = options.path || path;
  const platform = options.platform || process.platform;
  const resolvedRoot = pathApi.resolve(rootDir);
  const resolvedCandidate = pathApi.resolve(candidatePath);
  const normRoot = platform === 'win32' ? resolvedRoot.toLowerCase() : resolvedRoot;
  const normCand = platform === 'win32' ? resolvedCandidate.toLowerCase() : resolvedCandidate;
  const prefix = normRoot.endsWith(pathApi.sep) ? normRoot : normRoot + pathApi.sep;
  return normCand.startsWith(prefix) && normCand.length > prefix.length;
}

/**
 * Verify that rootDir AND every ancestor directory from the volume/filesystem root down to rootDir
 * is a real directory with NO symbolic links or NTFS directory junctions.
 */
function verifySafeDirectoryRoot(rootDir, options = {}) {
  if (typeof rootDir !== 'string' || !rootDir.trim()) {
    return { ok: false, reason: 'root-unreadable', realRoot: null };
  }
  const fsApi = options.fs || fs;
  const pathApi = options.path || path;
  const platform = options.platform || process.platform;

  const realpathFn =
    typeof fsApi.realpathSync?.native === 'function'
      ? fsApi.realpathSync.native
      : fsApi.realpathSync;

  const resolvedRoot = pathApi.resolve(rootDir);
  const fsRoot = pathApi.parse(resolvedRoot).root;
  const relFromFsRoot = pathApi.relative(fsRoot, resolvedRoot);
  if (!relFromFsRoot || relFromFsRoot.startsWith('..') || pathApi.isAbsolute(relFromFsRoot)) {
    return { ok: false, reason: 'root-is-volume-root', realRoot: null };
  }

  let realParent;
  try {
    realParent = realpathFn(fsRoot);
  } catch {
    return { ok: false, reason: 'root-unreadable', realRoot: null };
  }

  const segments = relFromFsRoot.split(pathApi.sep).filter(Boolean);
  let cursor = fsRoot;

  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    const isRootTarget = i === segments.length - 1;
    cursor = pathApi.join(cursor, segment);

    let st;
    try {
      st = fsApi.lstatSync(cursor);
    } catch {
      return { ok: false, reason: 'root-unreadable', realRoot: null };
    }

    if (st.isSymbolicLink()) {
      return {
        ok: false,
        reason: isRootTarget ? 'root-symlink' : 'root-ancestor-reparse-point',
        realRoot: null,
      };
    }

    if (!st.isDirectory()) {
      return {
        ok: false,
        reason: isRootTarget ? 'root-not-directory' : 'root-ancestor-not-directory',
        realRoot: null,
      };
    }

    let realCursor;
    try {
      realCursor = realpathFn(cursor);
    } catch {
      return {
        ok: false,
        reason: isRootTarget ? 'root-realpath-failed' : 'root-ancestor-realpath-failed',
        realRoot: null,
      };
    }

    const realCursorParent = pathApi.dirname(realCursor);
    if (!isSameNormalizedPath(realCursorParent, realParent, pathApi, platform)) {
      return {
        ok: false,
        reason: isRootTarget ? 'root-junction' : 'root-ancestor-junction',
        realRoot: null,
      };
    }

    const realBase = pathApi.basename(realCursor);
    if (!isSegmentNameMatch(realBase, segment, platform)) {
      return {
        ok: false,
        reason: isRootTarget ? 'root-junction' : 'root-ancestor-junction',
        realRoot: null,
      };
    }

    realParent = realCursor;
  }

  return { ok: true, reason: 'verified', realRoot: realParent };
}

/**
 * Filesystem-verified full-chain realpath & symlink/junction containment check.
 * 1. Verifies rootDir and EVERY ancestor from the volume root down has no symlink or junction.
 * 2. Walks every segment from rootDir down to candidatePath rejecting symlinks/junctions.
 * 3. Distinguishes already-gone targets (ENOENT beneath a verified safe chain) from unreadable/unsafe paths.
 */
function verifyRealPathInsideRoot(candidatePath, rootDir, options = {}) {
  const fsApi = options.fs || fs;
  const pathApi = options.path || path;
  const platform = options.platform || process.platform;
  const expectDirectory = Boolean(options.expectDirectory);

  if (!isPathInsideRoot(candidatePath, rootDir, { path: pathApi, platform })) {
    return { ok: false, reason: 'outside-root-lexical', missing: false };
  }

  const rootCheck = verifySafeDirectoryRoot(rootDir, { fs: fsApi, path: pathApi, platform });
  if (!rootCheck.ok) {
    return { ok: false, reason: rootCheck.reason, missing: false };
  }

  const realRoot = rootCheck.realRoot;
  const realpathFn =
    typeof fsApi.realpathSync?.native === 'function'
      ? fsApi.realpathSync.native
      : fsApi.realpathSync;

  const resolvedRoot = pathApi.resolve(rootDir);
  const resolvedCandidate = pathApi.resolve(candidatePath);
  const relative = pathApi.relative(resolvedRoot, resolvedCandidate);
  if (!relative || relative.startsWith('..') || pathApi.isAbsolute(relative)) {
    return { ok: false, reason: 'outside-root-relative', missing: false };
  }

  const segments = relative.split(pathApi.sep).filter(Boolean);
  let cursor = resolvedRoot;
  let realParent = realRoot;

  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    const isLast = i === segments.length - 1;
    cursor = pathApi.join(cursor, segment);

    let st;
    try {
      st = fsApi.lstatSync(cursor);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return { ok: false, reason: 'already-gone', missing: true };
      }
      return { ok: false, reason: 'unreadable', missing: false };
    }

    if (st.isSymbolicLink()) {
      return {
        ok: false,
        reason: isLast ? 'target-symlink' : 'ancestor-reparse-point',
        missing: false,
      };
    }

    if (!isLast) {
      if (!st.isDirectory()) {
        return { ok: false, reason: 'ancestor-not-directory', missing: false };
      }
      let realCursor;
      try {
        realCursor = realpathFn(cursor);
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          return { ok: false, reason: 'already-gone', missing: true };
        }
        return { ok: false, reason: 'ancestor-realpath-failed', missing: false };
      }
      if (
        !isPathInsideRoot(realCursor, realRoot, { path: pathApi, platform }) ||
        !isSameNormalizedPath(pathApi.dirname(realCursor), realParent, pathApi, platform) ||
        !isSegmentNameMatch(pathApi.basename(realCursor), segment, platform)
      ) {
        return { ok: false, reason: 'ancestor-junction-escape', missing: false };
      }
      realParent = realCursor;
    } else if (expectDirectory) {
      if (!st.isDirectory()) {
        return { ok: false, reason: 'target-not-directory', missing: false };
      }
      let realTarget;
      try {
        realTarget = realpathFn(cursor);
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          return { ok: false, reason: 'already-gone', missing: true };
        }
        return { ok: false, reason: 'target-realpath-failed', missing: false };
      }
      if (
        !isPathInsideRoot(realTarget, realRoot, { path: pathApi, platform }) ||
        !isSameNormalizedPath(pathApi.dirname(realTarget), realParent, pathApi, platform) ||
        !isSegmentNameMatch(pathApi.basename(realTarget), segment, platform)
      ) {
        return { ok: false, reason: 'target-junction-escape', missing: false };
      }
    } else {
      if (!st.isFile()) {
        return { ok: false, reason: 'target-not-file', missing: false };
      }
      let realTarget;
      try {
        realTarget = realpathFn(cursor);
      } catch (err) {
        if (err && err.code === 'ENOENT') {
          return { ok: false, reason: 'already-gone', missing: true };
        }
        return { ok: false, reason: 'target-realpath-failed', missing: false };
      }
      if (
        !isPathInsideRoot(realTarget, realRoot, { path: pathApi, platform }) ||
        !isSameNormalizedPath(pathApi.dirname(realTarget), realParent, pathApi, platform) ||
        !isSegmentNameMatch(pathApi.basename(realTarget), segment, platform)
      ) {
        return { ok: false, reason: 'target-realpath-escape', missing: false };
      }
    }
  }

  return { ok: true, reason: 'verified', missing: false };
}

// ============================================================================
// Activity Optimization Profiles & System Tray Rules
// ============================================================================

const POWER_PLAN_GUIDS = {
  balanced: '381b4222-f694-41f0-9685-ff5bb260df2e',
  'high-performance': '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
  'power-saver': 'a1841308-3541-4fab-bc81-f71556f20b4a',
};

const GUID_TO_POWER_TARGET = {
  '381b4222-f694-41f0-9685-ff5bb260df2e': 'balanced',
  '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c': 'high-performance',
  'a1841308-3541-4fab-bc81-f71556f20b4a': 'power-saver',
};

const PROFILE_IDS = ['work', 'gaming', 'movie', 'design', 'coding', 'battery'];

const PROFILE_META = {
  work: { id: 'work', title: 'Balanced Work', shortLabel: 'Work' },
  gaming: { id: 'gaming', title: 'Gaming Boost', shortLabel: 'Gaming' },
  movie: { id: 'movie', title: 'Cinema / Movie', shortLabel: 'Movie' },
  design: { id: 'design', title: 'Graphic Design', shortLabel: 'Design' },
  coding: { id: 'coding', title: 'Deep Coding', shortLabel: 'Coding' },
  battery: { id: 'battery', title: 'Battery Saver', shortLabel: 'Battery' },
};

const DEFAULT_PROFILE_LEVERS = {
  work: {
    powerPlan: { enabled: true, target: 'balanced' },
    displaySleep: { enabled: true, monitorAcMin: 15, standbyAcMin: 30, monitorDcMin: 5, standbyDcMin: 15 },
    gameMode: { enabled: true, value: false },
    transparency: { enabled: true, value: true },
    flushDns: { enabled: false },
  },
  gaming: {
    powerPlan: { enabled: true, target: 'high-performance' },
    displaySleep: { enabled: true, monitorAcMin: 30, standbyAcMin: 0, monitorDcMin: 10, standbyDcMin: 20 },
    gameMode: { enabled: true, value: true },
    transparency: { enabled: true, value: false },
    flushDns: { enabled: true },
  },
  movie: {
    powerPlan: { enabled: true, target: 'balanced' },
    displaySleep: { enabled: true, monitorAcMin: 0, standbyAcMin: 0, monitorDcMin: 0, standbyDcMin: 0 },
    gameMode: { enabled: true, value: false },
    transparency: { enabled: true, value: true },
    flushDns: { enabled: false },
  },
  design: {
    powerPlan: { enabled: true, target: 'high-performance' },
    displaySleep: { enabled: true, monitorAcMin: 30, standbyAcMin: 0, monitorDcMin: 10, standbyDcMin: 30 },
    gameMode: { enabled: true, value: false },
    transparency: { enabled: true, value: false },
    flushDns: { enabled: false },
  },
  coding: {
    powerPlan: { enabled: true, target: 'high-performance' },
    displaySleep: { enabled: true, monitorAcMin: 30, standbyAcMin: 60, monitorDcMin: 10, standbyDcMin: 20 },
    gameMode: { enabled: true, value: false },
    transparency: { enabled: true, value: false },
    flushDns: { enabled: true },
  },
  battery: {
    powerPlan: { enabled: true, target: 'power-saver' },
    displaySleep: { enabled: true, monitorAcMin: 3, standbyAcMin: 10, monitorDcMin: 2, standbyDcMin: 5 },
    gameMode: { enabled: true, value: false },
    transparency: { enabled: true, value: false },
    flushDns: { enabled: false },
  },
};

const VALID_POWER_TARGETS = new Set(['balanced', 'high-performance', 'power-saver']);
const POWER_GUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidProfileId(profileId) {
  return typeof profileId === 'string' && Object.prototype.hasOwnProperty.call(DEFAULT_PROFILE_LEVERS, profileId);
}

function isValidPowerGuid(guid) {
  return typeof guid === 'string' && POWER_GUID_REGEX.test(guid.trim());
}

function clampTimeoutMinutes(value, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(480, Math.round(num)));
}

function cloneDefaultLevers(profileId) {
  const base = DEFAULT_PROFILE_LEVERS[isValidProfileId(profileId) ? profileId : 'work'];
  return {
    powerPlan: { ...base.powerPlan },
    displaySleep: { ...base.displaySleep },
    gameMode: { ...base.gameMode },
    transparency: { ...base.transparency },
    flushDns: { ...base.flushDns },
  };
}

/**
 * Merge and strictly sanitize user-supplied optimization levers against preset defaults.
 */
function sanitizeProfileLevers(profileId, candidate) {
  const defaults = cloneDefaultLevers(profileId);
  if (!candidate || typeof candidate !== 'object') {
    return defaults;
  }

  const pp = candidate.powerPlan && typeof candidate.powerPlan === 'object' ? candidate.powerPlan : {};
  const ds = candidate.displaySleep && typeof candidate.displaySleep === 'object' ? candidate.displaySleep : {};
  const gm = candidate.gameMode && typeof candidate.gameMode === 'object' ? candidate.gameMode : {};
  const tr = candidate.transparency && typeof candidate.transparency === 'object' ? candidate.transparency : {};
  const dns = candidate.flushDns && typeof candidate.flushDns === 'object' ? candidate.flushDns : {};

  return {
    powerPlan: {
      enabled: typeof pp.enabled === 'boolean' ? pp.enabled : defaults.powerPlan.enabled,
      target: VALID_POWER_TARGETS.has(pp.target) ? pp.target : defaults.powerPlan.target,
    },
    displaySleep: {
      enabled: typeof ds.enabled === 'boolean' ? ds.enabled : defaults.displaySleep.enabled,
      monitorAcMin: clampTimeoutMinutes(ds.monitorAcMin, defaults.displaySleep.monitorAcMin),
      standbyAcMin: clampTimeoutMinutes(ds.standbyAcMin, defaults.displaySleep.standbyAcMin),
      monitorDcMin: clampTimeoutMinutes(ds.monitorDcMin, defaults.displaySleep.monitorDcMin),
      standbyDcMin: clampTimeoutMinutes(ds.standbyDcMin, defaults.displaySleep.standbyDcMin),
    },
    gameMode: {
      enabled: typeof gm.enabled === 'boolean' ? gm.enabled : defaults.gameMode.enabled,
      value: typeof gm.value === 'boolean' ? gm.value : defaults.gameMode.value,
    },
    transparency: {
      enabled: typeof tr.enabled === 'boolean' ? tr.enabled : defaults.transparency.enabled,
      value: typeof tr.value === 'boolean' ? tr.value : defaults.transparency.value,
    },
    flushDns: {
      enabled: typeof dns.enabled === 'boolean' ? dns.enabled : defaults.flushDns.enabled,
    },
  };
}

/**
 * Parse `powercfg /getactivescheme` output cleanly.
 */
function parsePowercfgActiveScheme(stdout) {
  const text = String(stdout || '');
  const guidMatch = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(text);
  if (!guidMatch) {
    return { guid: null, name: null, target: null };
  }
  const guid = guidMatch[1].toLowerCase();
  const nameMatch = /\(([^)]+)\)/.exec(text);
  const name = nameMatch && nameMatch[1] ? nameMatch[1].trim() : null;
  const target = GUID_TO_POWER_TARGET[guid] || 'custom';
  return { guid, name, target };
}

/**
 * Parse `powercfg /q SCHEME_CURRENT SUB_VIDEO VIDEOIDLE` (or SUB_SLEEP STANDBYIDLE)
 * into AC and DC timeout minutes (hex seconds -> rounded integer minutes).
 */
function parsePowercfgTimeoutOutput(stdout) {
  const text = String(stdout || '');
  if (!text.trim()) {
    return { acMin: null, dcMin: null };
  }

  let acHex = null;
  let dcHex = null;

  const acLabelMatch = /AC[^:\r\n]*:\s*0x([0-9a-f]+)/i.exec(text);
  const dcLabelMatch = /DC[^:\r\n]*:\s*0x([0-9a-f]+)/i.exec(text);
  if (acLabelMatch) acHex = acLabelMatch[1];
  if (dcLabelMatch) dcHex = dcLabelMatch[1];

  // Fallback for non-English Windows locales: take the last two 8-digit hex setting lines
  if (!acHex || !dcHex) {
    const lines = text.split(/\r?\n/);
    const settingHexes = [];
    for (const line of lines) {
      const m = /:\s*0x([0-9a-f]{8})\s*$/i.exec(line.trim());
      if (m) settingHexes.push(m[1]);
    }
    if (settingHexes.length >= 2) {
      if (!acHex) acHex = settingHexes[settingHexes.length - 2];
      if (!dcHex) dcHex = settingHexes[settingHexes.length - 1];
    }
  }

  const hexToMin = (hex) => {
    if (!hex) return null;
    const seconds = Number.parseInt(hex, 16);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    if (seconds === 0) return 0;
    return clampTimeoutMinutes(Math.round(seconds / 60), 0);
  };

  return {
    acMin: hexToMin(acHex),
    dcMin: hexToMin(dcHex),
  };
}

/**
 * Parse `reg query <key> /v <valueName>` output into a tri-state DWORD snapshot.
 *
 * Tri-state:
 *  - { exists: true, value: <number> }  value present; full DWORD preserved (not normalized to 0/1)
 *  - { exists: false, value: null }     value/key confirmed absent ("unable to find")
 *  - { exists: null, value: null, error } unreadable (access denied, wrong type, unparseable)
 *
 * Absent vs unreadable matters for baseline restore: a confirmed-absent value may be
 * deleted to restore the pre-profile state; an unreadable value must never be deleted
 * because we cannot prove it did not exist before.
 */
function parseRegDwordOutput(stdout, valueName) {
  const text = String(stdout || '');
  const trimmed = text.trim();
  const escaped = String(valueName || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Access denied / unreadable -> unknown, never fabricate absence
  if (/Access is denied/i.test(trimmed)) {
    return { exists: null, value: null, error: 'registry access denied' };
  }

  // Value or key confirmed absent
  if (/ERROR:|unable to find|The system was unable to find/i.test(trimmed)) {
    return { exists: false, value: null };
  }

  const pattern = new RegExp(`${escaped}\\s+REG_DWORD\\s+0x([0-9a-f]+)`, 'i');
  const match = pattern.exec(text);
  if (match) {
    const parsed = Number.parseInt(match[1], 16);
    if (Number.isFinite(parsed)) {
      return { exists: true, value: parsed };
    }
  }

  // Value name present but not a DWORD (wrong type), or present but unparseable
  if (new RegExp(escaped, 'i').test(text)) {
    return { exists: null, value: null, error: 'registry value is not a DWORD or could not be parsed' };
  }

  return { exists: null, value: null, error: 'registry query output could not be parsed' };
}

/**
 * Aggregate per-lever profile execution steps honestly.
 * ok is true ONLY when at least one lever succeeded and zero levers failed.
 */
function evaluateProfileApplyOutcome(steps) {
  const list = Array.isArray(steps) ? steps : [];
  let appliedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;

  for (const step of list) {
    if (!step) continue;
    if (step.status === 'applied') appliedCount += 1;
    else if (step.status === 'failed') failedCount += 1;
    else if (step.status === 'skipped') skippedCount += 1;
  }

  if (appliedCount === 0 && failedCount === 0) {
    return { ok: false, status: 'noop', appliedCount, failedCount, skippedCount };
  }
  if (failedCount === 0) {
    return { ok: true, status: 'applied', appliedCount, failedCount, skippedCount };
  }
  if (appliedCount > 0) {
    return { ok: false, status: 'partial', appliedCount, failedCount, skippedCount };
  }
  return { ok: false, status: 'failed', appliedCount, failedCount, skippedCount };
}

/**
 * Build an ordered, lossless list of Windows restoration operations from a baseline snapshot.
 * Switches back to the original power scheme GUID FIRST before restoring AC/DC timeouts on it.
 * Never fabricates defaults for missing/null measurements.
 */
function planBaselineRestoreSteps(baseline) {
  if (!baseline || typeof baseline !== 'object') {
    return [];
  }

  const ops = [];

  if (isValidPowerGuid(baseline.powerSchemeGuid)) {
    ops.push({
      kind: 'power-guid',
      lever: 'powerPlan',
      label: 'Restore Power Plan',
      guid: baseline.powerSchemeGuid.trim().toLowerCase(),
      name: baseline.powerSchemeName || 'Original Power Plan',
    });
  }

  const t = baseline.timeouts && typeof baseline.timeouts === 'object' ? baseline.timeouts : {};
  const timeoutFields = [
    { key: 'monitorAcMin', setting: 'monitor-timeout-ac', label: 'Display Timeout (AC)' },
    { key: 'standbyAcMin', setting: 'standby-timeout-ac', label: 'Sleep Timeout (AC)' },
    { key: 'monitorDcMin', setting: 'monitor-timeout-dc', label: 'Display Timeout (DC)' },
    { key: 'standbyDcMin', setting: 'standby-timeout-dc', label: 'Sleep Timeout (DC)' },
  ];

  for (const field of timeoutFields) {
    const raw = t[field.key];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 480) {
      ops.push({
        kind: 'power-timeout',
        lever: 'displaySleep',
        setting: field.setting,
        minutes: Math.round(raw),
        label: field.label,
      });
    }
  }

  const regFields = [
    {
      key: 'gameMode',
      lever: 'gameMode',
      label: 'Windows Game Mode',
      regPath: 'HKCU\\Software\\Microsoft\\GameBar',
      valueName: 'AutoGameModeEnabled',
    },
    {
      key: 'transparency',
      lever: 'transparency',
      label: 'Visual Transparency',
      regPath: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize',
      valueName: 'EnableTransparency',
    },
  ];

  for (const field of regFields) {
    const snap = baseline[field.key];
    if (!snap || typeof snap !== 'object' || typeof snap.exists !== 'boolean') {
      continue;
    }
    if (snap.exists === true && typeof snap.value === 'number' && Number.isFinite(snap.value)) {
      ops.push({
        kind: 'reg-dword-set',
        lever: field.lever,
        label: field.label,
        regPath: field.regPath,
        valueName: field.valueName,
        value: snap.value,
      });
    } else if (snap.exists === false) {
      ops.push({
        kind: 'reg-dword-delete',
        lever: field.lever,
        label: field.label,
        regPath: field.regPath,
        valueName: field.valueName,
      });
    }
    // exists === null -> unknown/unreadable; never fabricate a restore op for it
  }

  return ops;
}

/**
 * Determine whether closing the main window should hide to the Windows System Tray.
 */
function shouldHideWindowOnClose(minimizeToTrayOnClose, isQuitting) {
  return !Boolean(isQuitting) && Boolean(minimizeToTrayOnClose);
}

/**
 * Build a concise tray tooltip reflecting active profile, busy state, or baseline.
 */
function buildTrayTooltip(state = {}) {
  if (state.busyProfileId && isValidProfileId(state.busyProfileId)) {
    return `CorePulse · Applying ${PROFILE_META[state.busyProfileId].title}...`;
  }
  if (state.restoringBaseline) {
    return 'CorePulse · Restoring Original Baseline...';
  }
  if (state.activeProfileId && isValidProfileId(state.activeProfileId)) {
    return `CorePulse · Active: ${PROFILE_META[state.activeProfileId].title}`;
  }
  if (state.activePowerName) {
    return `CorePulse · ${state.activePowerName}`;
  }
  return 'CorePulse Smart Performance';
}

// ============================================================================
// Filesystem Measurement, Cache Discovery & Safe Enumerated Cleanup Helpers
// ============================================================================

function formatMB(bytes) {
  const num = Number(bytes || 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Number((num / (1024 * 1024)).toFixed(1));
}

function formatMBLabel(mb) {
  const num = Number(mb || 0);
  if (!Number.isFinite(num) || num <= 0) return '0 MB';
  if (num >= 1024) {
    return `${(num / 1024).toFixed(2)} GB`;
  }
  return `${Math.round(num)} MB`;
}

function getCrashDumpDirs() {
  const candidates = [];
  if (process.platform === 'win32') {
    const winDir = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
    candidates.push(path.join(winDir, 'Temp'));
    if (process.env.LOCALAPPDATA) {
      candidates.push(path.join(process.env.LOCALAPPDATA, 'CrashDumps'));
    }
  }
  return candidates.filter((dir) => {
    try {
      return fs.existsSync(dir) && fs.lstatSync(dir).isDirectory();
    } catch {
      return false;
    }
  });
}

function getBrowserCacheDirs() {
  const localAppData = process.env.LOCALAPPDATA;
  if (process.platform !== 'win32' || !localAppData) {
    return [];
  }
  const candidates = [
    path.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache', 'Cache_Data'),
    path.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Code Cache'),
    path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Cache', 'Cache_Data'),
    path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Code Cache'),
    path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Cache', 'Cache_Data'),
    path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Code Cache'),
  ];
  return candidates.filter((dir) => {
    try {
      return fs.existsSync(dir) && fs.lstatSync(dir).isDirectory();
    } catch {
      return false;
    }
  });
}

function measureDirectoryWithFiles(rootDir, maxEntries = 8000, options = {}) {
  const fsApi = options.fs || fs;
  const pathApi = options.path || path;
  const platform = options.platform || process.platform;
  const limit = Math.max(1, Number(maxEntries) || 8000);

  if (typeof rootDir !== 'string' || !rootDir.trim()) {
    return { bytes: 0, files: 0, filePaths: [], capHit: false, blockedRoot: false };
  }

  const rootCheck = verifySafeDirectoryRoot(rootDir, { fs: fsApi, path: pathApi, platform });
  if (!rootCheck.ok) {
    const isBlocked =
      rootCheck.reason.includes('symlink') ||
      rootCheck.reason.includes('junction') ||
      rootCheck.reason.includes('reparse');
    return { bytes: 0, files: 0, filePaths: [], capHit: false, blockedRoot: isBlocked };
  }

  let bytes = 0;
  let files = 0;
  let capHit = false;
  const filePaths = [];
  const stack = [{ dir: rootDir, depth: 0 }];

  while (stack.length > 0) {
    if (files >= limit) {
      capHit = true;
      break;
    }
    const current = stack.pop();
    if (current.depth > 8) continue;

    let entries;
    try {
      entries = fsApi.readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (files >= limit) {
        capHit = true;
        break;
      }
      const fullPath = pathApi.join(current.dir, entry.name);
      try {
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          const dirCheck = verifyRealPathInsideRoot(fullPath, rootDir, {
            fs: fsApi,
            path: pathApi,
            platform,
            expectDirectory: true,
          });
          if (dirCheck.ok) {
            stack.push({ dir: fullPath, depth: current.depth + 1 });
          }
        } else if (entry.isFile()) {
          const fileCheck = verifyRealPathInsideRoot(fullPath, rootDir, {
            fs: fsApi,
            path: pathApi,
            platform,
          });
          if (!fileCheck.ok) continue;
          const stat = fsApi.lstatSync(fullPath);
          if (stat.isSymbolicLink() || !stat.isFile()) continue;
          bytes += stat.size;
          files += 1;
          filePaths.push(fullPath);
        }
      } catch {
        // Skip unreadable or vanished entries
      }
    }
  }

  return { bytes, files, filePaths, capHit, blockedRoot: false };
}

function measureDirectoriesWithFiles(dirs, maxEntriesPerRoot = 8000, options = {}) {
  const list = Array.isArray(dirs) ? dirs : [];
  let bytes = 0;
  let files = 0;
  let capHit = false;
  const filePaths = [];
  const blockedRoots = [];

  for (const dir of list) {
    const res = measureDirectoryWithFiles(dir, maxEntriesPerRoot, options);
    bytes += res.bytes;
    files += res.files;
    if (res.capHit) capHit = true;
    if (res.blockedRoot) blockedRoots.push(dir);
    for (const fp of res.filePaths) {
      filePaths.push(fp);
    }
  }

  return { bytes, files, filePaths, capHit, blockedRoots };
}

function deleteEnumeratedFiles(filePaths, allowedRoots, options = {}) {
  const fsApi = options.fs || fs;
  const pathApi = options.path || path;
  const platform = options.platform || process.platform;

  let freedBytes = 0;
  let removedFiles = 0;
  let alreadyGoneFiles = 0;
  let skippedFiles = 0;
  const remainingFiles = [];
  const roots = Array.isArray(allowedRoots) ? allowedRoots.filter(Boolean) : [];
  const list = Array.isArray(filePaths) ? filePaths : [];

  for (const filePath of list) {
    if (typeof filePath !== 'string' || !filePath) continue;

    let matchingRoot = null;
    let isAlreadyGone = false;
    for (const root of roots) {
      const check = verifyRealPathInsideRoot(filePath, root, {
        fs: fsApi,
        path: pathApi,
        platform,
      });
      if (check.ok) {
        matchingRoot = root;
        break;
      }
      if (check.reason === 'already-gone') {
        isAlreadyGone = true;
      }
    }

    if (!matchingRoot) {
      if (isAlreadyGone) {
        alreadyGoneFiles += 1;
      } else {
        skippedFiles += 1;
        remainingFiles.push(filePath);
      }
      continue;
    }

    try {
      const lstat = fsApi.lstatSync(filePath);
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        skippedFiles += 1;
        remainingFiles.push(filePath);
        continue;
      }
      const size = lstat.size;
      fsApi.unlinkSync(filePath);
      freedBytes += size;
      removedFiles += 1;
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        alreadyGoneFiles += 1;
      } else {
        skippedFiles += 1;
        remainingFiles.push(filePath);
      }
    }
  }

  return { freedBytes, removedFiles, alreadyGoneFiles, skippedFiles, remainingFiles };
}

module.exports = {
  PROTECTED_PROCESS_NAMES,
  UNSCANNED_MODULE_IDS,
  MODULE_CATEGORY_MAP,
  POWER_PLAN_GUIDS,
  GUID_TO_POWER_TARGET,
  PROFILE_IDS,
  PROFILE_META,
  DEFAULT_PROFILE_LEVERS,
  normalizeProcessName,
  isProtectedProcess,
  expandWindowsEnvVars,
  resolveRunCommandExecutable,
  computeSystemCpuPercent,
  computeProcessCpuPercent,
  evaluateRepairOutcome,
  evaluateDiskCleanOutcome,
  evaluateRecycleBinResult,
  evaluateCategorySummary,
  buildTaskSchedulerXml,
  parseTaskSchedulerXml,
  resolveHeadlessPowerRequirement,
  shouldRunOnCurrentPower,
  applyScheduleTransition,
  buildStartupApprovedBytes,
  isStartupApprovedEnabled,
  isAllowedNavigationUrl,
  isPathInsideRoot,
  verifySafeDirectoryRoot,
  verifyRealPathInsideRoot,
  isValidProfileId,
  isValidPowerGuid,
  clampTimeoutMinutes,
  cloneDefaultLevers,
  sanitizeProfileLevers,
  parsePowercfgActiveScheme,
  parsePowercfgTimeoutOutput,
  parseRegDwordOutput,
  evaluateProfileApplyOutcome,
  planBaselineRestoreSteps,
  shouldHideWindowOnClose,
  buildTrayTooltip,
  formatMB,
  formatMBLabel,
  getCrashDumpDirs,
  getBrowserCacheDirs,
  measureDirectoryWithFiles,
  measureDirectoriesWithFiles,
  deleteEnumeratedFiles,
};
