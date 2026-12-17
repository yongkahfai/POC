import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  HelpCircle,
  PlugZap,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { formatStorageMB, formatTime12 } from '../hooks/usePerformanceStore';
import {
  ScanPhase,
  ScanSchedule,
  ScheduleFrequency,
  Weekday,
} from '../types/performance';

interface SidebarRailProps {
  scanPhase: ScanPhase;
  totalUnresolved: number;
  reclaimableMB: number;
  lastResolvedSummary: { fixedCount: number; reclaimedMB: number };
  onStartScan: () => void;
  onRunRepair: () => void;
  onOpenUtility: () => void;
  schedule: ScanSchedule;
  onUpdateSchedule: (patch: Partial<ScanSchedule>) => void;
}

const WEEKDAYS: Weekday[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const FREQUENCY_LABELS: Record<ScheduleFrequency, string> = {
  daily: 'Every day',
  weekly: 'Once a week',
  monthly: 'Once a month',
};

function computeNextRunText(schedule: ScanSchedule): string {
  if (!schedule.enabled) return 'Automatic scans paused';
  const timeLabel = formatTime12(schedule.time24);
  if (schedule.frequency === 'daily') {
    return `Next scheduled run: Daily at ${timeLabel}`;
  }
  if (schedule.frequency === 'weekly') {
    return `Next scheduled run: ${schedule.dayOfWeek} at ${timeLabel}`;
  }
  return `Next scheduled run: Day ${schedule.dayOfMonth} of month at ${timeLabel}`;
}

export function SidebarRail({
  scanPhase,
  totalUnresolved,
  reclaimableMB,
  lastResolvedSummary,
  onStartScan,
  onRunRepair,
  onOpenUtility,
  schedule,
  onUpdateSchedule,
}: SidebarRailProps) {
  const [scheduleEditorOpen, setScheduleEditorOpen] = useState(false);
  const [showHelpTip, setShowHelpTip] = useState(false);

  const scheduleSummaryValue = useMemo(() => {
    const timeLabel = formatTime12(schedule.time24);
    if (schedule.frequency === 'daily') return timeLabel;
    if (schedule.frequency === 'weekly') return `${schedule.dayOfWeek} | ${timeLabel}`;
    return `Day ${schedule.dayOfMonth} | ${timeLabel}`;
  }, [schedule]);

  const isBusy = scanPhase === 'scanning' || scanPhase === 'fixing';

  return (
    <aside aria-label="System protection and schedule controls" className="space-y-5">
      {/* Right Card 1: Free Full Protection & Quick Action Card */}
      <div className="relative overflow-hidden rounded-xl border border-white/[0.08] bg-[#1E1F23] px-6 pb-6 pt-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(ellipse_at_top,_rgba(30,79,189,0.42),_transparent_72%)]"
        />

        <div className="relative flex flex-col items-center text-center">
          <div className="rounded bg-[#254496] px-3 py-1 text-xs font-semibold text-[#E2E8F0]">
            Full Access · Free
          </div>

          <div className="mt-6 flex h-16 w-16 items-center justify-center">
            {scanPhase === 'healthy' ? (
              <ShieldCheck className="h-14 w-14 text-[#4ADE80]" strokeWidth={1.6} />
            ) : (
              <svg
                viewBox="0 0 64 64"
                className="h-14 w-14"
                aria-hidden="true"
                fill="none"
              >
                <path
                  d="M28 10C29.5 22 34 26.5 46 28C34 29.5 29.5 34 28 46C26.5 34 22 29.5 10 28C22 26.5 26.5 22 28 10Z"
                  fill="#F5B951"
                />
                <path
                  d="M47 10C47.7 15.2 49.8 17.3 55 18C49.8 18.7 47.7 20.8 47 26C46.3 20.8 44.2 18.7 39 18C44.2 17.3 46.3 15.2 47 10Z"
                  fill="#F8CB77"
                />
              </svg>
            )}
          </div>

          {scanPhase === 'results' && totalUnresolved > 0 ? (
            <>
              <h2 className="mt-5 font-display text-lg font-semibold leading-snug text-white tabular-nums">
                {totalUnresolved} {totalUnresolved === 1 ? 'issue' : 'issues'}{' '}
                ready to repair
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#A1A8B3] tabular-nums">
                {reclaimableMB > 0
                  ? `Fix everything in one click and reclaim up to ${formatStorageMB(reclaimableMB)} at no cost.`
                  : 'Apply all recommended tune-up and security fixes in one click.'}
              </p>
              <button
                type="button"
                onClick={onRunRepair}
                className="mt-6 cursor-pointer inline-flex items-center gap-2 rounded-full bg-[#9CC7FF] px-6 py-2.5 text-sm font-semibold text-[#0F172A] whitespace-nowrap transition-all duration-150 hover:bg-[#B4D5FF] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <Wrench className="h-4 w-4" />
                Fix all issues
              </button>
            </>
          ) : scanPhase === 'healthy' ? (
            <>
              <h2 className="mt-5 font-display text-lg font-semibold leading-snug text-white">
                PC protection is up to date
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#A1A8B3] tabular-nums">
                {lastResolvedSummary.fixedCount} issues resolved
                {lastResolvedSummary.reclaimedMB > 0
                  ? ` · ${formatStorageMB(lastResolvedSummary.reclaimedMB)} freed`
                  : ''}
              </p>
              <div className="mt-3 flex items-center gap-1.5 text-xs text-[#4ADE80]">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>All automated tools unlocked for free</span>
              </div>
              <button
                type="button"
                onClick={onOpenUtility}
                className="mt-5 cursor-pointer rounded-full border border-white/20 bg-white/[0.04] px-5 py-2 text-sm font-medium text-[#E5E7EB] whitespace-nowrap transition-colors duration-150 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9CC7FF]"
              >
                Open Smart Utility
              </button>
            </>
          ) : (
            <>
              <h2 className="mt-5 font-display text-lg font-semibold leading-snug text-white">
                Boost your device&apos;s performance completely free
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#A1A8B3]">
                Scan, fix issues automatically, and run scheduled weekly tune-ups
                with no subscription required.
              </p>
              <button
                type="button"
                disabled={isBusy}
                onClick={onStartScan}
                className={`mt-6 rounded-full px-6 py-2.5 text-sm font-semibold whitespace-nowrap transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
                  isBusy
                    ? 'cursor-not-allowed bg-[#313540] text-[#94A3B8]'
                    : 'cursor-pointer bg-[#9CC7FF] text-[#0F172A] hover:bg-[#B4D5FF] active:scale-[0.98]'
                }`}
              >
                {scanPhase === 'scanning'
                  ? 'Scanning PC...'
                  : scanPhase === 'fixing'
                    ? 'Repairing...'
                    : 'Run full scan'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Right Card 2: Schedule Scan Card matching screenshot */}
      <div className="rounded-xl border border-white/[0.08] bg-[#1E1F23] p-5">
        <h2 className="font-display text-lg font-semibold text-white">
          Schedule scan
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-[#A1A8B3]">
          Enable scans and define a schedule. Scans only run when the device is
          plugged in.
        </p>

        {/* Unified bordered schedule control container matching screenshot */}
        <div className="mt-4 rounded-lg border border-white/15 bg-[#191A1E] divide-y divide-white/10">
          {/* Enable scan row */}
          <div className="flex items-center justify-between gap-3 px-4 py-3.5">
            <span className="text-sm font-semibold text-white">Enable scan</span>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowHelpTip((prev) => !prev)}
                aria-label="About scheduled scans"
                aria-expanded={showHelpTip}
                className="cursor-pointer rounded-full p-1 text-[#A1A8B3] transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-[#9CC7FF]"
              >
                <HelpCircle className="h-4 w-4" />
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={schedule.enabled}
                aria-label="Enable scheduled scan"
                onClick={() => onUpdateSchedule({ enabled: !schedule.enabled })}
                className={`cursor-pointer relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9CC7FF] ${
                  schedule.enabled ? 'bg-[#9CC7FF]' : 'bg-[#3A3D46]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full transition-transform duration-150 ${
                    schedule.enabled
                      ? 'translate-x-6 bg-[#0F172A]'
                      : 'translate-x-1 bg-[#D1D5DB]'
                  }`}
                />
              </button>
            </div>
          </div>

          {showHelpTip && (
            <div className="flex items-start gap-2.5 bg-[#15171C] px-4 py-3 text-xs leading-relaxed text-[#B4BCC8]">
              <PlugZap className="mt-0.5 h-4 w-4 shrink-0 text-[#9CC7FF]" />
              <span>
                Scheduled scans register with Windows Task Scheduler using AC
                power detection so your laptop battery is never drained while
                unplugged.
              </span>
            </div>
          )}

          {/* Frequency & Day/Time trigger row */}
          <button
            type="button"
            disabled={!schedule.enabled}
            onClick={() => setScheduleEditorOpen((prev) => !prev)}
            aria-expanded={scheduleEditorOpen}
            className={`flex w-full items-center justify-between gap-2 px-4 py-3.5 text-left text-sm transition-colors duration-150 ${
              schedule.enabled
                ? 'cursor-pointer hover:bg-white/[0.03]'
                : 'cursor-not-allowed opacity-50'
            }`}
          >
            <span className="font-medium text-[#E5E7EB] whitespace-nowrap">
              {FREQUENCY_LABELS[schedule.frequency]}
            </span>
            <span className="flex items-center gap-2 font-mono text-xs text-white tabular-nums whitespace-nowrap">
              <span>{scheduleSummaryValue}</span>
              <ChevronDown
                className={`h-4 w-4 text-[#A1A8B3] transition-transform duration-150 ${
                  scheduleEditorOpen ? 'rotate-180' : ''
                }`}
              />
            </span>
          </button>

          {/* Inline Schedule Editor */}
          {scheduleEditorOpen && schedule.enabled && (
            <div className="space-y-4 bg-[#15161A] px-4 py-4">
              <div>
                <label className="block text-xs font-medium text-[#A1A8B3]">
                  Frequency
                </label>
                <div className="mt-2 grid grid-cols-3 gap-1.5 rounded-lg bg-[#1E1F23] p-1">
                  {(['daily', 'weekly', 'monthly'] as ScheduleFrequency[]).map(
                    (freq) => (
                      <button
                        key={freq}
                        type="button"
                        onClick={() => onUpdateSchedule({ frequency: freq })}
                        className={`cursor-pointer rounded-md px-2 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                          schedule.frequency === freq
                            ? 'bg-[#255BD3] text-white'
                            : 'text-[#A1A8B3] hover:text-white'
                        }`}
                      >
                        {freq === 'daily'
                          ? 'Daily'
                          : freq === 'weekly'
                            ? 'Weekly'
                            : 'Monthly'}
                      </button>
                    )
                  )}
                </div>
              </div>

              {schedule.frequency === 'weekly' && (
                <div>
                  <label className="block text-xs font-medium text-[#A1A8B3]">
                    Day of week
                  </label>
                  <div className="mt-2 grid grid-cols-7 gap-1">
                    {WEEKDAYS.map((day) => (
                      <button
                        key={day}
                        type="button"
                        onClick={() => onUpdateSchedule({ dayOfWeek: day })}
                        className={`cursor-pointer rounded py-1.5 text-[11px] font-medium transition-colors ${
                          schedule.dayOfWeek === day
                            ? 'bg-[#9CC7FF] text-[#0F172A] font-semibold'
                            : 'bg-[#1E1F23] text-[#CBD5E1] hover:bg-[#2A2D34]'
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
                    htmlFor="schedule-day-of-month"
                    className="block text-xs font-medium text-[#A1A8B3]"
                  >
                    Day of month (1–28)
                  </label>
                  <input
                    id="schedule-day-of-month"
                    type="number"
                    min={1}
                    max={28}
                    value={schedule.dayOfMonth}
                    onChange={(e) => {
                      const val = Math.max(
                        1,
                        Math.min(28, Number(e.target.value) || 1)
                      );
                      onUpdateSchedule({ dayOfMonth: val });
                    }}
                    className="mt-1.5 w-full rounded-md border border-white/15 bg-[#1E1F23] px-3 py-2 font-mono text-xs text-white tabular-nums focus:border-[#9CC7FF] focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="schedule-time-input"
                  className="block text-xs font-medium text-[#A1A8B3]"
                >
                  Start time
                </label>
                <input
                  id="schedule-time-input"
                  type="time"
                  value={schedule.time24}
                  onChange={(e) =>
                    onUpdateSchedule({ time24: e.target.value || '14:55' })
                  }
                  className="mt-1.5 w-full rounded-md border border-white/15 bg-[#1E1F23] px-3 py-2 font-mono text-xs text-white tabular-nums focus:border-[#9CC7FF] focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>

        <p className="mt-3 font-mono text-[11px] text-[#8B93A1] tabular-nums">
          {computeNextRunText(schedule)}
        </p>
      </div>
    </aside>
  );
}
