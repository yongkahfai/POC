import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Play,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import {
  CategorySummary,
  formatStorageMB,
  formatTime12,
} from '../hooks/usePerformanceStore';
import {
  CategoryId,
  DiagnosticModule,
  ProofMetrics,
  ScanPhase,
  ScanSchedule,
  ScheduledScanHistoryEntry,
  ScheduleFrequency,
  Weekday,
} from '../types/performance';
import { ResultsOverviewTab } from './ResultsOverviewTab';

interface OverviewWorkspaceProps {
  isDesktop: boolean;
  scanPhase: ScanPhase;
  scanProgress: number;
  currentScanLabel: string;
  filesScanned: number;
  fixProgress: number;
  currentFixLabel: string;
  modules: DiagnosticModule[];
  stats: {
    totalUnresolved: number;
    totalSelected: number;
    reclaimableMB: number;
    byCategory: Record<CategoryId, number>;
    byCategorySummary: Record<CategoryId, CategorySummary>;
    scannedCount: number;
    unavailableCount: number;
    notScannedCount: number;
  };
  lastResolvedSummary: {
    fixedCount: number;
    skippedCount: number;
    reclaimedMB: number;
  };
  proofMetrics: ProofMetrics;
  schedule: ScanSchedule;
  scheduleBusy: boolean;
  scheduledHistory: ScheduledScanHistoryEntry[];
  hostname: string;
  onStartScan: () => void;
  onCancelScan: () => void;
  onRunRepair: (targetIds?: string[]) => void;
  onToggleFinding: (moduleId: string, findingId: string) => void;
  onUpdateSchedule: (patch: Partial<ScanSchedule>) => void;
}

const WEEKDAYS: Weekday[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function OverviewWorkspace({
  isDesktop,
  scanPhase,
  scanProgress,
  currentScanLabel,
  filesScanned,
  fixProgress,
  currentFixLabel,
  modules,
  stats,
  lastResolvedSummary,
  proofMetrics,
  schedule,
  scheduleBusy,
  scheduledHistory,
  hostname,
  onStartScan,
  onCancelScan,
  onRunRepair,
  onToggleFinding,
  onUpdateSchedule,
}: OverviewWorkspaceProps) {
  const [scheduleEditorOpen, setScheduleEditorOpen] = useState(false);

  // Truthful ring indicator: never invent a fake pre-scan score
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const ringPercent =
    scanPhase === 'scanning'
      ? scanProgress
      : scanPhase === 'fixing'
        ? fixProgress
        : scanPhase === 'idle'
          ? 0
          : stats.scannedCount > 0
            ? Math.round(
                ((stats.scannedCount -
                  Math.min(stats.scannedCount, stats.totalUnresolved)) /
                  stats.scannedCount) *
                  100
              )
            : 0;

  const dashOffset =
    circumference - (Math.max(0, Math.min(100, ringPercent)) / 100) * circumference;

  const ringStroke =
    scanPhase === 'healthy' && stats.unavailableCount === 0
      ? '#34D399'
      : scanPhase === 'results' && stats.totalUnresolved > 0
        ? '#FBBF24'
        : stats.unavailableCount > 0 && scanPhase !== 'idle'
          ? '#F59E0B'
          : '#38BDF8';

  const latestScheduledRun = scheduledHistory[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Hero Diagnostic Command Surface */}
      <section
        aria-label="PC health summary"
        className="relative overflow-hidden rounded-2xl border border-white/[0.09] bg-gradient-to-br from-[#131C31] via-[#151B29] to-[#161920] p-6 sm:p-7"
      >
        <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          {/* Left: Precision Diagnostic Ring + Primary Status Copy */}
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
            <div className="relative flex h-[136px] w-[136px] shrink-0 items-center justify-center">
              <svg
                className="h-full w-full -rotate-90"
                viewBox="0 0 132 132"
                aria-hidden="true"
              >
                <circle
                  cx="66"
                  cy="66"
                  r={radius}
                  fill="none"
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="9"
                />
                <circle
                  cx="66"
                  cy="66"
                  r={radius}
                  fill="none"
                  stroke={ringStroke}
                  strokeWidth="9"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                  className="transition-all duration-300 ease-out"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                {scanPhase === 'idle' ? (
                  <>
                    <span className="font-display text-base font-semibold text-white">
                      Ready
                    </span>
                    <span className="mt-0.5 text-[11px] text-[#94A3B8]">
                      Not scanned
                    </span>
                  </>
                ) : scanPhase === 'scanning' || scanPhase === 'fixing' ? (
                  <>
                    <span className="font-mono text-2xl font-semibold text-white tabular-nums">
                      {ringPercent}%
                    </span>
                    <span className="mt-0.5 text-[11px] text-[#94A3B8]">
                      {scanPhase === 'scanning' ? 'Scanning' : 'Cleaning'}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="font-mono text-2xl font-semibold text-white tabular-nums">
                      {stats.totalUnresolved}
                    </span>
                    <span className="mt-0.5 text-[11px] text-[#94A3B8]">
                      {stats.totalUnresolved === 1 ? 'Finding' : 'Findings'}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="min-w-0 max-w-xl">
              <div className="text-xs font-medium text-[#7DD3FC]">
                {hostname} · {isDesktop ? 'Local Windows Diagnostic Engine' : 'Browser Sample Preview'}
              </div>

              {scanPhase === 'idle' && (
                <>
                  <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-white">
                    Ready for a local PC diagnostic scan
                  </h1>
                  <p className="mt-2 text-sm leading-relaxed text-[#A3B0C2]">
                    Inspects user temp folders, crash dumps, Recycle Bin, Chromium
                    browser caches, broken local shortcuts, orphaned HKCU startup
                    keys, System Event errors, Windows Defender, and Windows
                    Firewall.
                  </p>
                </>
              )}

              {scanPhase === 'scanning' && (
                <>
                  <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-white">
                    Running diagnostic scan
                  </h1>
                  <p className="mt-2 text-sm text-[#A3B0C2]">
                    {currentScanLabel || 'Querying local folders and Windows APIs...'}
                  </p>
                </>
              )}

              {scanPhase === 'results' && (
                <>
                  <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-white">
                    {stats.totalUnresolved}{' '}
                    {stats.totalUnresolved === 1 ? 'finding' : 'findings'} detected
                  </h1>
                  <p className="mt-2 text-sm leading-relaxed text-[#A3B0C2]">
                    {stats.reclaimableMB > 0
                      ? `Up to ${formatStorageMB(stats.reclaimableMB)} measured across selected cleanable findings (${filesScanned.toLocaleString()} items inspected). Review items below before confirming cleanup.`
                      : `${filesScanned.toLocaleString()} items inspected across ${stats.scannedCount} scanned modules. Review each finding below before applying changes.`}
                  </p>
                </>
              )}

              {scanPhase === 'fixing' && (
                <>
                  <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight text-white">
                    Applying verified cleanup
                  </h1>
                  <p className="mt-2 text-sm text-[#A3B0C2] truncate">
                    {currentFixLabel || 'Processing selected targets...'}
                  </p>
                </>
              )}

              {scanPhase === 'healthy' && (
                <>
                  <h1 className="mt-1.5 flex items-center gap-2 font-display text-2xl font-semibold tracking-tight text-white">
                    {stats.unavailableCount > 0 ? (
                      <AlertTriangle className="h-6 w-6 text-[#F59E0B] shrink-0" />
                    ) : (
                      <CheckCircle2 className="h-6 w-6 text-[#34D399] shrink-0" />
                    )}
                    {stats.unavailableCount > 0
                      ? 'Checks clear (some unavailable)'
                      : `All ${modules.length} checks passed`}
                  </h1>
                  <p className="mt-2 text-sm leading-relaxed text-[#A3B0C2]">
                    {lastResolvedSummary.fixedCount > 0
                      ? `Cleaned ${lastResolvedSummary.fixedCount} ${
                          lastResolvedSummary.fixedCount === 1 ? 'item' : 'items'
                        }${
                          lastResolvedSummary.reclaimedMB > 0
                            ? ` and reclaimed ${formatStorageMB(
                                lastResolvedSummary.reclaimedMB
                              )}`
                            : ''
                        }.${lastResolvedSummary.skippedCount > 0 ? ` ${lastResolvedSummary.skippedCount} partial or skipped.` : ''}`
                      : `Inspected ${filesScanned.toLocaleString()} items across ${stats.scannedCount} of ${modules.length} checks${stats.unavailableCount > 0 ? ` (${stats.unavailableCount} unavailable under current permissions)` : ''}.`}
                  </p>
                </>
              )}
            </div>
          </div>

          {/* Right: Single High-Priority Action Cluster */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {scanPhase === 'scanning' ? (
              <button
                type="button"
                onClick={onCancelScan}
                className="cursor-pointer inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#1D222D] px-4 py-2.5 text-sm font-semibold text-[#E2E8F0] whitespace-nowrap transition-colors hover:bg-[#262C3A]"
              >
                <X className="h-4 w-4" />
                Cancel Scan
              </button>
            ) : scanPhase === 'results' && stats.totalSelected > 0 ? (
              <>
                <button
                  type="button"
                  onClick={() => onRunRepair()}
                  className="cursor-pointer inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#3B82F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7DD3FC]"
                >
                  <Wrench className="h-4 w-4" />
                  Clean Selected ({stats.totalSelected})
                </button>
                <button
                  type="button"
                  onClick={onStartScan}
                  className="cursor-pointer inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#1D222D] px-4 py-2.5 text-sm font-semibold text-[#CBD5E1] whitespace-nowrap transition-colors hover:bg-[#262C3A] hover:text-white"
                >
                  Re-scan
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={scanPhase === 'fixing'}
                onClick={onStartScan}
                className="cursor-pointer inline-flex items-center gap-2 rounded-lg bg-[#7DD3FC] px-5 py-2.5 text-sm font-semibold text-[#0B1120] whitespace-nowrap transition-colors hover:bg-[#BAE6FD] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7DD3FC]"
              >
                <Play className="h-4 w-4 fill-current" />
                {scanPhase === 'healthy' ? 'Run New Scan' : 'Run PC Scan'}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Truthful Before -> After Proof Strip */}
      <section
        aria-label="Measured session results"
        className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4"
      >
        <div className="rounded-xl border border-white/[0.08] bg-[#161920] p-4">
          <div className="text-xs font-medium text-[#8B95A5]">
            Findings Before / After
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono text-xl font-semibold text-white tabular-nums">
            <span>{proofMetrics.beforeIssues ?? '—'}</span>
            <ArrowRight className="h-3.5 w-3.5 text-[#64748B]" />
            <span
              className={
                proofMetrics.afterIssues === 0
                  ? 'text-[#34D399]'
                  : 'text-[#7DD3FC]'
              }
            >
              {proofMetrics.afterIssues ?? '—'}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#788395]">
            {proofMetrics.beforeIssues !== null
              ? 'Measured in current session'
              : 'Run a scan to measure'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#161920] p-4">
          <div className="text-xs font-medium text-[#8B95A5]">
            Verified Storage Reclaimed
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-[#34D399] tabular-nums">
            {proofMetrics.reclaimedMB > 0
              ? formatStorageMB(proofMetrics.reclaimedMB)
              : '0 MB'}
          </div>
          <div className="mt-1 text-[11px] text-[#788395]">
            {proofMetrics.filesRemoved > 0
              ? `${proofMetrics.filesRemoved.toLocaleString()} deleted files counted`
              : 'Only confirmed deletions counted'}
          </div>
          {proofMetrics.filesMovedToRecycleMB > 0 && (
            <div className="mt-1 text-[11px] text-[#FBBF24]">
              {formatStorageMB(proofMetrics.filesMovedToRecycleMB)} moved to Recycle Bin (recoverable)
            </div>
          )}
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#161920] p-4">
          <div className="text-xs font-medium text-[#8B95A5]">
            Checks Completed
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-white tabular-nums">
            {scanPhase === 'idle' ? '—' : `${stats.scannedCount} / ${modules.length}`}
          </div>
          <div className="mt-1 text-[11px] text-[#788395]">
            {stats.unavailableCount > 0
              ? `${stats.unavailableCount} unavailable`
              : 'All displayed checks run locally'}
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#161920] p-4">
          <div className="text-xs font-medium text-[#8B95A5]">
            Startup Entries Disabled
          </div>
          <div className="mt-2 font-mono text-xl font-semibold text-[#7DD3FC] tabular-nums">
            {proofMetrics.startupDisabledCount}
          </div>
          <div className="mt-1 text-[11px] text-[#788395]">
            Managed via StartupApproved\Run
          </div>
        </div>
      </section>

      {/* Automated Task Scheduler Bar (Fix 3) */}
      <section
        aria-label="Automated scan schedule"
        className="rounded-xl border border-white/[0.08] bg-[#161920] px-5 py-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <CalendarClock
              className="h-5 w-5 text-[#7DD3FC] shrink-0"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <div className="font-display text-sm font-semibold text-white">
                Windows Task Scheduler Scan
              </div>
              <div className="mt-0.5 text-xs text-[#8B95A5]">
                {schedule.enabled
                  ? `Scheduled ${schedule.frequency} (${
                      schedule.frequency === 'weekly'
                        ? schedule.dayOfWeek
                        : schedule.frequency === 'monthly'
                          ? `Day ${schedule.dayOfMonth}`
                          : 'Every day'
                    }) at ${formatTime12(schedule.time24)}${
                      schedule.pluggedInOnly ? ' · AC power only' : ''
                    }`
                  : 'No Windows Task Scheduler job is currently registered'}
              </div>
              {latestScheduledRun && (
                <div className="mt-1 font-mono text-[11px] text-[#788395]">
                  Last scheduled run ({latestScheduledRun.status}):{' '}
                  {latestScheduledRun.note}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              role="switch"
              disabled={scheduleBusy}
              aria-checked={schedule.enabled}
              aria-label="Toggle scheduled scans"
              onClick={() => onUpdateSchedule({ enabled: !schedule.enabled })}
              className={`relative inline-flex h-6 w-11 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
                schedule.enabled ? 'bg-[#2563EB]' : 'bg-[#2B3140]'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  schedule.enabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>

            <button
              type="button"
              onClick={() => setScheduleEditorOpen((prev) => !prev)}
              className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#1D212B] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] whitespace-nowrap transition-colors hover:bg-[#242936] hover:text-white"
            >
              Configure
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${
                  scheduleEditorOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>
        </div>

        {scheduleEditorOpen && (
          <div className="mt-4 grid grid-cols-1 gap-4 border-t border-white/[0.07] pt-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8]">
                Frequency
              </label>
              <div className="mt-1.5 flex gap-1.5">
                {(['daily', 'weekly', 'monthly'] as ScheduleFrequency[]).map(
                  (freq) => (
                    <button
                      key={freq}
                      type="button"
                      disabled={scheduleBusy}
                      onClick={() => onUpdateSchedule({ frequency: freq })}
                      className={`cursor-pointer flex-1 rounded-md px-2.5 py-1.5 text-xs font-medium capitalize transition-colors ${
                        schedule.frequency === freq
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-[#1D212B] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {freq}
                    </button>
                  )
                )}
              </div>
            </div>

            {schedule.frequency === 'weekly' && (
              <div>
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Day of Week
                </label>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {WEEKDAYS.map((day) => (
                    <button
                      key={day}
                      type="button"
                      disabled={scheduleBusy}
                      onClick={() => onUpdateSchedule({ dayOfWeek: day })}
                      className={`cursor-pointer rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                        schedule.dayOfWeek === day
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-[#1D212B] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {day}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {schedule.frequency === 'monthly' && (
              <div>
                <label
                  htmlFor="schedule-dom"
                  className="block text-xs font-medium text-[#94A3B8]"
                >
                  Day of Month (1–28)
                </label>
                <input
                  id="schedule-dom"
                  type="number"
                  min={1}
                  max={28}
                  value={schedule.dayOfMonth}
                  onChange={(e) =>
                    onUpdateSchedule({
                      dayOfMonth: Math.max(
                        1,
                        Math.min(28, Number(e.target.value) || 1)
                      ),
                    })
                  }
                  className="mt-1.5 w-full rounded-md border border-white/12 bg-[#11141B] px-3 py-1.5 font-mono text-xs text-white"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="schedule-time"
                className="block text-xs font-medium text-[#94A3B8]"
              >
                Scan Time
              </label>
              <div className="mt-1.5 flex items-center gap-3">
                <input
                  id="schedule-time"
                  type="time"
                  value={schedule.time24}
                  onChange={(e) => onUpdateSchedule({ time24: e.target.value })}
                  className="rounded-md border border-white/12 bg-[#11141B] px-3 py-1.5 font-mono text-xs text-white"
                />
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#CBD5E1]">
                  <input
                    type="checkbox"
                    checked={schedule.pluggedInOnly}
                    onChange={(e) =>
                      onUpdateSchedule({ pluggedInOnly: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded border-white/25 accent-[#2563EB]"
                  />
                  Plugged in only
                </label>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Detailed Category Findings Explorer */}
      <ResultsOverviewTab
        scanPhase={scanPhase}
        modules={modules}
        byCategorySummary={stats.byCategorySummary}
        onToggleFinding={onToggleFinding}
        onFixSingleModule={(ids) => onRunRepair(ids)}
      />

      {/* Quiet local safety footnote */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-[#64748B]">
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-[#34D399]" />
          Only disclosed files from your latest scan are cleaned; locked files are skipped safely.
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-[#7DD3FC]" />
          CorePulse does not create System Restore points — confirm each cleanup before running.
        </span>
      </div>
    </div>
  );
}
