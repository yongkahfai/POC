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
      const skippedFiles = Number(metrics.skippedFiles || 0);
      if (removedFiles > 0 && skippedFiles === 0) {
        return { fixed: true, partial: false, reason: 'cleaned' };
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
      const fixed = targetCount > 0 && verifiedAbsentCount === targetCount;
      return {
        fixed,
        partial: !fixed && verifiedAbsentCount > 0,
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
    if (skippedFiles > 0 && (removedFiles > 0 || recycleEmptied)) {
      return {
        ok: false,
        partial: true,
        error: `Partially cleaned: ${removedFiles} items removed, ${skippedFiles} locked or skipped.`,
      };
    }
    if (removedFiles === 0 && !(recycleRequested && recycleEmptied)) {
      return {
        ok: false,
        partial: false,
        error: 'No enumerated files could be deleted (files may be locked or already cleaned).',
      };
    }
    return { ok: true, partial: false, error: null };
  }

  // Single folder target (f-temp-win, f-temp-shader)
  if (removedFiles > 0 && skippedFiles === 0) {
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

/**
 * Lexical containment check (does not inspect filesystem reparse points).
 */
function isPathInsideRoot(candidatePath, rootDir) {
  if (!candidatePath || !rootDir) return false;
  const resolvedRoot = path.resolve(rootDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const normRoot = process.platform === 'win32' ? resolvedRoot.toLowerCase() : resolvedRoot;
  const normCand = process.platform === 'win32' ? resolvedCandidate.toLowerCase() : resolvedCandidate;
  return normCand.startsWith(normRoot + path.sep);
}

/**
 * Item 2 fix: Filesystem-verified realpath & intermediate symlink/junction containment check.
 * Walks every path segment from rootDir down to candidatePath verifying NO intermediate
 * directory (or final target) is a symbolic link/junction, AND verifies canonical realpath
 * stays strictly inside realpath(rootDir).
 */
function verifyRealPathInsideRoot(candidatePath, rootDir, options = {}) {
  const fsApi = options.fs || fs;
  const expectDirectory = Boolean(options.expectDirectory);

  if (!isPathInsideRoot(candidatePath, rootDir)) {
    return { ok: false, reason: 'outside-root-lexical' };
  }

  const realpathFn =
    typeof fsApi.realpathSync?.native === 'function'
      ? fsApi.realpathSync.native
      : fsApi.realpathSync;

  let realRoot;
  try {
    realRoot = realpathFn(path.resolve(rootDir));
  } catch {
    return { ok: false, reason: 'root-unreadable' };
  }

  const resolvedRoot = path.resolve(rootDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const relative = path.relative(resolvedRoot, resolvedCandidate);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return { ok: false, reason: 'outside-root-relative' };
  }

  // Walk each segment from resolvedRoot -> resolvedCandidate rejecting symlinks/junctions
  const segments = relative.split(path.sep).filter(Boolean);
  let cursor = resolvedRoot;
  for (let i = 0; i < segments.length; i += 1) {
    cursor = path.join(cursor, segments[i]);
    let st;
    try {
      st = fsApi.lstatSync(cursor);
    } catch {
      return { ok: false, reason: 'missing-or-unreadable' };
    }
    if (st.isSymbolicLink()) {
      return { ok: false, reason: i < segments.length - 1 ? 'ancestor-reparse-point' : 'target-symlink' };
    }

    const isLast = i === segments.length - 1;
    if (!isLast) {
      if (!st.isDirectory()) {
        return { ok: false, reason: 'ancestor-not-directory' };
      }
      // Verify canonical realpath of every intermediate directory stays inside realRoot
      // (catches Windows NTFS directory junctions that lstat may report as directories)
      try {
        const realCursor = realpathFn(cursor);
        if (!isPathInsideRoot(realCursor, realRoot)) {
          return { ok: false, reason: 'ancestor-junction-escape' };
        }
      } catch {
        return { ok: false, reason: 'ancestor-realpath-failed' };
      }
    } else if (expectDirectory) {
      if (!st.isDirectory()) {
        return { ok: false, reason: 'target-not-directory' };
      }
      try {
        const realTarget = realpathFn(cursor);
        if (!isPathInsideRoot(realTarget, realRoot)) {
          return { ok: false, reason: 'target-junction-escape' };
        }
      } catch {
        return { ok: false, reason: 'target-realpath-failed' };
      }
    } else {
      if (!st.isFile()) {
        return { ok: false, reason: 'target-not-file' };
      }
      try {
        const realTarget = realpathFn(cursor);
        if (!isPathInsideRoot(realTarget, realRoot)) {
          return { ok: false, reason: 'target-realpath-escape' };
        }
      } catch {
        return { ok: false, reason: 'target-realpath-failed' };
      }
    }
  }

  return { ok: true, reason: 'verified' };
}

module.exports = {
  PROTECTED_PROCESS_NAMES,
  UNSCANNED_MODULE_IDS,
  MODULE_CATEGORY_MAP,
  normalizeProcessName,
  isProtectedProcess,
  expandWindowsEnvVars,
  resolveRunCommandExecutable,
  computeSystemCpuPercent,
  computeProcessCpuPercent,
  evaluateRepairOutcome,
  evaluateDiskCleanOutcome,
  evaluateCategorySummary,
  buildTaskSchedulerXml,
  parseTaskSchedulerXml,
  shouldRunOnCurrentPower,
  applyScheduleTransition,
  buildStartupApprovedBytes,
  isStartupApprovedEnabled,
  isAllowedNavigationUrl,
  isPathInsideRoot,
  verifyRealPathInsideRoot,
};
