'use strict';

const path = require('node:path');

/**
 * Protected Windows & CorePulse process names (lowercased, without .exe).
 * Fix 2: Expanded denylist covering shell experience hosts and input hosts.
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
 * Modules that currently have no real Windows diagnostic check implemented.
 * Fix 4: These must always be marked 'not-scanned' and never 'All clear' / 'Healthy'.
 */
const UNSCANNED_MODULE_IDS = new Set([
  'network-adapter',
  'background-bandwidth',
  'startup-threats',
  'browser-hijackers',
  'security-policies',
]);

/**
 * All 13 diagnostic module IDs grouped by their category.
 */
const MODULE_CATEGORY_MAP = {
  performance: [
    'accumulated-junk',
    'usability-issues',
    'windows-settings',
    'system-errors',
    'registry-errors',
  ],
  internet: [
    'dns-routing',
    'browser-bottlenecks',
    'network-adapter',
    'background-bandwidth',
  ],
  protection: [
    'startup-threats',
    'browser-hijackers',
    'defender-firewall',
    'security-policies',
  ],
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
 * Fix 1: Parse a Windows HKCU Run command string without truncating unquoted paths with spaces.
 * Rules:
 * - Expand %VAR% environment variables first.
 * - If quoted ("C:\Program Files\App\app.exe" --flag), extract the quoted segment.
 * - If unquoted, test the full trimmed string first; if not found, test progressive
 *   space-delimited prefixes (C:\Program, C:\Program Files\Vendor\app.exe, ...) against fileExists.
 * - Only flag isOrphaned === true when the resolved candidate looks like a local drive path
 *   (^[A-Za-z]:\\) AND no candidate prefix exists as a file.
 * - Never flag non-local or command-name-only entries (e.g. "rundll32.exe ...", UNC paths) as orphaned.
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

  // Quoted executable path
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

  // Unquoted command line: expand env vars on full string first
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

  // 1. Test full expanded path first (handles path with spaces and no args)
  if (fileExists(expanded)) {
    return {
      raw: trimmed,
      resolvedPath: expanded,
      isLocalDrivePath: true,
      exists: true,
      isOrphaned: false,
    };
  }

  // 2. Test progressive space-delimited prefixes (matching Windows CreateProcess behavior)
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

  // 3. Also test if the command ends right before a switch like /arg or -arg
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
 * Fix 2: Compute system CPU percentage from two explicit os.cpus() snapshots.
 * Returns null if delta is zero/invalid rather than fabricating a fake 5%.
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
 * Fix 2: Compute real per-process CPU % from two TotalProcessorTime (seconds) readings.
 * Returns null on first sample or invalid elapsed time.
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
 * Fix 1, 5, 6: Strict repair outcome evaluator so no finding is marked fixed when nothing succeeded.
 */
function evaluateRepairOutcome(kind, metrics = {}) {
  switch (kind) {
    case 'file-cleanup': {
      const removedFiles = Number(metrics.removedFiles || 0);
      return {
        fixed: removedFiles > 0,
        reason: removedFiles > 0 ? 'cleaned' : 'no-files-removed',
      };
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
        reason: emptySucceeded ? 'recycle-bin-emptied' : 'recycle-bin-failed',
      };
    }
    case 'defender-update': {
      const updated = Boolean(metrics.updated);
      return {
        fixed: updated,
        reason: updated ? 'definitions-updated' : 'update-failed',
      };
    }
    default:
      return { fixed: false, reason: 'manual-only' };
  }
}

/**
 * Fix 4 & 7: Summarize a diagnostic category honestly.
 * A category is 'all-clear' ONLY when every module in it was 'scanned' AND has 0 unresolved findings.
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
 * Fix 3: Escape XML characters for Windows Task Scheduler XML definitions.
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
 * Fix 3: Build valid Windows Task Scheduler XML supporting frequency, time, and AC-power constraint.
 */
function buildTaskSchedulerXml(schedule, execPath) {
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(schedule?.time24 || ''));
  const hours = timeMatch ? timeMatch[1] : '14';
  const minutes = timeMatch ? timeMatch[2] : '55';
  const startBoundary = `2026-01-01T${hours}:${minutes}:00`;
  const freq = schedule?.frequency === 'daily' || schedule?.frequency === 'monthly' ? schedule.frequency : 'weekly';
  const pluggedInOnly = Boolean(schedule?.pluggedInOnly);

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
  <Settings>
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
 * Fix 3: Parse Windows Task Scheduler XML output from `schtasks /Query /XML`.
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
  const pluggedInOnly = batteryMatch ? batteryMatch[1].toLowerCase() === 'true' : true;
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
 * Fix 3: Pure schedule transition helper so failed create/delete preserves previous state.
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
 * Fix 9: Build standard Windows 10/11 StartupApproved\Run 12-byte REG_BINARY payload.
 * Byte 0: 0x02 = enabled, 0x03 = disabled.
 * Bytes 1..3: 0x00, 0x00, 0x00.
 * Bytes 4..11: 0x00..0x00 when enabled, or Windows FILETIME (64-bit little-endian) when disabled.
 */
function buildStartupApprovedBytes(enabled, nowMs = Date.now()) {
  const buf = Buffer.alloc(12, 0);
  buf[0] = enabled ? 0x02 : 0x03;
  if (!enabled) {
    // Convert Unix ms to Windows FILETIME (100-ns intervals since 1601-01-01)
    const EPOCH_DIFF_MS = 11644473600000n;
    const fileTime = (BigInt(Math.max(0, Math.floor(nowMs))) + EPOCH_DIFF_MS) * 10000n;
    buf.writeBigUInt64LE(fileTime, 4);
  }
  return buf;
}

/**
 * Fix 9: Interpret StartupApproved\Run binary bytes.
 * Windows treats an absent entry or even first byte (0x02 / 0x06) as enabled,
 * and odd first byte (0x03 / 0x07 / etc.) as disabled.
 */
function isStartupApprovedEnabled(bytes) {
  if (!bytes || bytes.length === 0) return true;
  const first = Number(bytes[0]);
  if (!Number.isFinite(first)) return true;
  return first % 2 === 0;
}

/**
 * Fix 14: Strict navigation allowlist for Electron webContents.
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
      // Convert file URL pathname to normalized path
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
 * Verify a child path strictly stays inside an allowed root directory (no path traversal).
 */
function isPathInsideRoot(candidatePath, rootDir) {
  if (!candidatePath || !rootDir) return false;
  const resolvedRoot = path.resolve(rootDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const normRoot = process.platform === 'win32' ? resolvedRoot.toLowerCase() : resolvedRoot;
  const normCand = process.platform === 'win32' ? resolvedCandidate.toLowerCase() : resolvedCandidate;
  return normCand.startsWith(normRoot + path.sep);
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
  evaluateCategorySummary,
  buildTaskSchedulerXml,
  parseTaskSchedulerXml,
  applyScheduleTransition,
  buildStartupApprovedBytes,
  isStartupApprovedEnabled,
  isAllowedNavigationUrl,
  isPathInsideRoot,
};
