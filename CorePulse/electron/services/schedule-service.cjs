'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runCommand, runPowerShell } = require('./run-command.cjs');
const {
  buildTaskSchedulerXml,
  parseTaskSchedulerXml,
  resolveHeadlessPowerRequirement,
  shouldRunOnCurrentPower,
} = require('../coreRules.cjs');

const TASK_NAME = 'CorePulseSmartPerformanceScan';

/**
 * Build the schedule service. Persists scheduled scan history inside app userData
 * (never %TEMP%) so CorePulse's own temp cleanup cannot erase its history.
 */
function createScheduleService(options = {}) {
  const getUserDataDir = typeof options.getUserDataDir === 'function' ? options.getUserDataDir : null;

  const getScheduledHistoryPath = () => {
    try {
      if (getUserDataDir) {
        const dir = getUserDataDir();
        if (dir) return path.join(dir, 'scheduled-scan-history.json');
      }
    } catch {
      // Fallback below when invoked outside Electron runtime
    }
    return path.join(os.tmpdir(), 'corepulse-scheduled-history.json');
  };

  function readScheduledHistory() {
    try {
      const file = getScheduledHistoryPath();
      if (!fs.existsSync(file)) return [];
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function appendScheduledHistory(entry) {
    try {
      const file = getScheduledHistoryPath();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const existing = readScheduledHistory();
      const updated = [entry, ...existing].slice(0, 25);
      const tmpFile = `${file}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify(updated, null, 2), 'utf8');
      fs.renameSync(tmpFile, file);
    } catch {
      // Non-fatal persistence error
    }
  }

  return {
    async queryTaskSchedulerState() {
      if (process.platform !== 'win32') {
        return { exists: false, schedule: null };
      }
      const res = await runCommand('schtasks.exe', ['/Query', '/TN', TASK_NAME, '/XML'], 10000);
      if (!res.ok || !res.stdout) {
        return {
          exists: false,
          schedule: null,
          error: res.stderr || res.error || 'Task Scheduler query failed.',
        };
      }
      const parsed = parseTaskSchedulerXml(res.stdout);
      if (!parsed) {
        return { exists: false, schedule: null, error: 'Task Scheduler XML could not be parsed.' };
      }
      return { exists: true, schedule: parsed };
    },

    async getSchedule() {
      const state = await this.queryTaskSchedulerState();
      return {
        ok: !state.error,
        exists: state.exists,
        schedule: state.schedule,
        error: state.error,
      };
    },

    async setSchedule(schedule, isRunningAsAdmin, execPath) {
      if (process.platform !== 'win32') {
        return { ok: false, error: 'Windows Task Scheduler is only available on Windows desktop.' };
      }

      if (!schedule || !schedule.enabled) {
        const existing = await this.queryTaskSchedulerState();
        const combinedErr = String(existing.error || '').toLowerCase();
        const notFound =
          combinedErr.includes('cannot find') ||
          combinedErr.includes('does not exist') ||
          combinedErr.includes('file specified');
        if (existing.error && !notFound) {
          return { ok: false, error: existing.error || 'Could not query Windows Task Scheduler.' };
        }
        if (!existing.exists) {
          return { ok: true, removed: true };
        }
        const delRes = await runCommand(
          'schtasks.exe',
          ['/Delete', '/TN', TASK_NAME, '/F'],
          12000
        );
        if (!delRes.ok) {
          return {
            ok: false,
            error: delRes.stderr || delRes.error || 'Could not remove Windows Task Scheduler job.',
          };
        }
        return { ok: true, removed: true };
      }

      const xml = buildTaskSchedulerXml(schedule, execPath, {
        runHighest: isRunningAsAdmin,
      });
      const tempXmlPath = path.join(os.tmpdir(), `corepulse-task-${process.pid}-${Date.now()}.xml`);
      try {
        const bom = Buffer.from([0xff, 0xfe]);
        const body = Buffer.from(xml, 'utf16le');
        fs.writeFileSync(tempXmlPath, Buffer.concat([bom, body]));

        const createRes = await runCommand(
          'schtasks.exe',
          ['/Create', '/F', '/TN', TASK_NAME, '/XML', tempXmlPath],
          15000
        );

        if (!createRes.ok) {
          return {
            ok: false,
            error: createRes.stderr || createRes.error || 'Could not register Windows Task Scheduler job.',
          };
        }
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to create Task Scheduler XML.',
        };
      } finally {
        try {
          if (fs.existsSync(tempXmlPath)) fs.unlinkSync(tempXmlPath);
        } catch {
          // Ignore cleanup error
        }
      }
    },

    async getScheduledHistory() {
      return readScheduledHistory();
    },

    appendScheduledHistory,

    async runScheduledScanHeadless(performScan) {
      const startedAt = new Date().toISOString();
      try {
        const taskState = await this.queryTaskSchedulerState();
        const powerPolicy = resolveHeadlessPowerRequirement(taskState);

        if (process.platform === 'win32' && powerPolicy.requireAcPower) {
          const powerRes = await runPowerShell(
            `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus`,
            8000
          );
          const powerDecision = shouldRunOnCurrentPower(true, powerRes);
          if (!powerDecision.allow) {
            appendScheduledHistory({
              timestamp: startedAt,
              status: powerDecision.status,
              issuesFound: 0,
              filesInspected: 0,
              note:
                powerDecision.status === 'skipped-on-battery'
                  ? powerPolicy.scheduleReadable
                    ? 'Skipped scheduled scan because PC was running on battery power.'
                    : 'Skipped scheduled scan because schedule XML could not be verified and PC was running on battery power.'
                  : powerPolicy.scheduleReadable
                    ? 'Skipped scheduled scan because AC power status could not be verified.'
                    : 'Skipped scheduled scan because neither schedule XML nor AC power status could be verified.',
            });
            return;
          }
        }

        const result = await performScan();
        const totalIssues = result
          ? Object.values(result.findingsByModule || {}).reduce((sum, list) => sum + list.length, 0)
          : 0;

        appendScheduledHistory({
          timestamp: startedAt,
          status: result ? 'completed' : 'failed',
          issuesFound: totalIssues,
          filesInspected: result?.filesInspected || 0,
          note: result
            ? `Scheduled scan inspected ${result.filesInspected.toLocaleString()} items and found ${totalIssues} finding${totalIssues === 1 ? '' : 's'}.`
            : 'Scheduled scan did not complete.',
        });
      } catch (err) {
        appendScheduledHistory({
          timestamp: startedAt,
          status: 'failed',
          issuesFound: 0,
          filesInspected: 0,
          note: err instanceof Error ? err.message : 'Scheduled scan failed.',
        });
      }
    },
  };
}

module.exports = {
  createScheduleService,
  TASK_NAME,
};
