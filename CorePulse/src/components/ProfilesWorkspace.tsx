import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  BatteryCharging,
  Briefcase,
  Check,
  CheckCircle2,
  Film,
  Gamepad2,
  Loader2,
  Palette,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Terminal,
  Wifi,
  X,
} from 'lucide-react';
import { PERFORMANCE_PROFILES } from '../data/diagnosticsData';
import {
  OptimizationLevers,
  PerformanceProfile,
  PerformanceProfileId,
  PowerPlanTarget,
  ProfileExecutionReport,
  ProfileSystemState,
  TrayPreferences,
} from '../types/performance';

interface ProfilesWorkspaceProps {
  isDesktop: boolean;
  activeProfile: PerformanceProfileId | null;
  activeProfileLabel: string | null;
  profileApplying: PerformanceProfileId | null;
  profileBaselineRestoring: boolean;
  profileStateRefreshing: boolean;
  profileSystemState: ProfileSystemState | null;
  profileBaseline: ProfileSystemState | null;
  customProfileLevers: Record<PerformanceProfileId, OptimizationLevers>;
  lastProfileReport: ProfileExecutionReport | null;
  trayPrefs: TrayPreferences;
  onApplyProfile: (id: PerformanceProfileId, overrideLevers?: OptimizationLevers) => void;
  onRestoreBaseline: () => void;
  onRefreshState: () => void;
  onUpdateLevers: (id: PerformanceProfileId, levers: OptimizationLevers) => void;
  onResetLevers: (id: PerformanceProfileId) => void;
  onUpdateTrayPrefs: (minimizeToTrayOnClose: boolean) => void;
  onMinimizeToTray: () => void;
  onFlushDns: () => void;
  onDismissReport: () => void;
}

const TIMEOUT_OPTIONS = [
  { value: 0, label: 'Never' },
  { value: 2, label: '2 min' },
  { value: 3, label: '3 min' },
  { value: 5, label: '5 min' },
  { value: 10, label: '10 min' },
  { value: 15, label: '15 min' },
  { value: 20, label: '20 min' },
  { value: 30, label: '30 min' },
  { value: 60, label: '60 min' },
  { value: 120, label: '120 min' },
];

const POWER_PLAN_LABELS: Record<PowerPlanTarget, string> = {
  balanced: 'Balanced',
  'high-performance': 'High Performance',
  'power-saver': 'Power Saver',
};

function ProfileIcon({
  iconKey,
  className,
}: {
  iconKey: PerformanceProfile['iconKey'];
  className?: string;
}) {
  switch (iconKey) {
    case 'briefcase':
      return <Briefcase className={className} aria-hidden="true" />;
    case 'gamepad':
      return <Gamepad2 className={className} aria-hidden="true" />;
    case 'film':
      return <Film className={className} aria-hidden="true" />;
    case 'palette':
      return <Palette className={className} aria-hidden="true" />;
    case 'terminal':
      return <Terminal className={className} aria-hidden="true" />;
    case 'battery':
      return <BatteryCharging className={className} aria-hidden="true" />;
  }
}

function formatMinutesShort(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '—';
  return minutes === 0 ? 'Never' : `${minutes}m`;
}

function formatRegSnap(snap: { exists: boolean | null; value: number | null } | undefined): string {
  if (!snap || snap.exists !== true || snap.value === null) return 'Default';
  return snap.value === 1 ? 'On' : 'Off';
}

function isCustomized(current: OptimizationLevers, defaults: OptimizationLevers): boolean {
  return (
    current.powerPlan.enabled !== defaults.powerPlan.enabled ||
    current.powerPlan.target !== defaults.powerPlan.target ||
    current.displaySleep.enabled !== defaults.displaySleep.enabled ||
    current.displaySleep.monitorAcMin !== defaults.displaySleep.monitorAcMin ||
    current.displaySleep.standbyAcMin !== defaults.displaySleep.standbyAcMin ||
    current.displaySleep.monitorDcMin !== defaults.displaySleep.monitorDcMin ||
    current.displaySleep.standbyDcMin !== defaults.displaySleep.standbyDcMin ||
    current.gameMode.enabled !== defaults.gameMode.enabled ||
    current.gameMode.value !== defaults.gameMode.value ||
    current.transparency.enabled !== defaults.transparency.enabled ||
    current.transparency.value !== defaults.transparency.value ||
    current.flushDns.enabled !== defaults.flushDns.enabled
  );
}

function summarizeLevers(levers: OptimizationLevers): string[] {
  const parts: string[] = [];
  if (levers.powerPlan.enabled) {
    parts.push(POWER_PLAN_LABELS[levers.powerPlan.target]);
  }
  if (levers.displaySleep.enabled) {
    parts.push(
      `Display ${formatMinutesShort(levers.displaySleep.monitorAcMin)} / Sleep ${formatMinutesShort(levers.displaySleep.standbyAcMin)}`
    );
  }
  if (levers.gameMode.enabled) {
    parts.push(`Game Mode ${levers.gameMode.value ? 'On' : 'Off'}`);
  }
  if (levers.transparency.enabled) {
    parts.push(`Transparency ${levers.transparency.value ? 'On' : 'Off'}`);
  }
  if (levers.flushDns.enabled) {
    parts.push('DNS Flush');
  }
  return parts;
}

function ToggleSwitch({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
        checked
          ? 'border-[#38BDF8]/60 bg-[#38BDF8]/30'
          : 'border-white/15 bg-white/[0.06]'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
          checked ? 'translate-x-4 bg-[#7DD3FC]' : 'translate-x-0.5 bg-[#8B95A5]'
        }`}
      />
    </button>
  );
}

export function ProfilesWorkspace({
  isDesktop,
  activeProfile,
  activeProfileLabel,
  profileApplying,
  profileBaselineRestoring,
  profileStateRefreshing,
  profileSystemState,
  profileBaseline,
  customProfileLevers,
  lastProfileReport,
  trayPrefs,
  onApplyProfile,
  onRestoreBaseline,
  onRefreshState,
  onUpdateLevers,
  onResetLevers,
  onUpdateTrayPrefs,
  onMinimizeToTray,
  onFlushDns,
  onDismissReport,
}: ProfilesWorkspaceProps) {
  const [editingProfileId, setEditingProfileId] = useState<PerformanceProfileId | null>(null);

  const editingProfile = useMemo(
    () => PERFORMANCE_PROFILES.find((p) => p.id === editingProfileId) || null,
    [editingProfileId]
  );

  const editingLevers = editingProfile
    ? customProfileLevers[editingProfile.id] || editingProfile.defaultLevers
    : null;

  const isBusy = profileApplying !== null || profileBaselineRestoring;
  const activePresetTitle = activeProfile
    ? PERFORMANCE_PROFILES.find((p) => p.id === activeProfile)?.title ?? activeProfile
    : null;

  const livePlanText =
    profileSystemState?.powerSchemeName || activeProfileLabel || 'Not detected';

  const baselineSummaryText = profileBaseline
    ? [
        profileBaseline.powerSchemeName || 'Original Plan',
        `AC ${formatMinutesShort(profileBaseline.timeouts.monitorAcMin)}/${formatMinutesShort(profileBaseline.timeouts.standbyAcMin)}`,
        `Game Mode ${formatRegSnap(profileBaseline.gameMode)}`,
        `Transparency ${formatRegSnap(profileBaseline.transparency)}`,
      ].join(' · ')
    : null;

  return (
    <div className="space-y-5">
      {/* Live Windows State, One-Click Restore Baseline & System Tray Strip */}
      <section className="rounded-xl border border-white/[0.08] bg-[#161920] divide-y divide-white/[0.07]">
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h2 className="font-display text-sm font-semibold text-white">
                Live Windows Optimization State
              </h2>
              <span className="text-xs text-[#647084]">·</span>
              <span className="font-mono text-xs text-[#7DD3FC] tabular-nums">
                {activePresetTitle ? `Profile: ${activePresetTitle}` : 'Profile: Baseline / Custom'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-[#9CA7B8] tabular-nums">
              <span>
                Power: <strong className="font-medium text-white">{livePlanText}</strong>
              </span>
              <span className="text-[#4B5565]">·</span>
              <span>
                AC Display/Sleep:{' '}
                <strong className="font-medium text-white">
                  {formatMinutesShort(profileSystemState?.timeouts.monitorAcMin)} /{' '}
                  {formatMinutesShort(profileSystemState?.timeouts.standbyAcMin)}
                </strong>
              </span>
              <span className="text-[#4B5565]">·</span>
              <span>
                DC:{' '}
                <strong className="font-medium text-white">
                  {formatMinutesShort(profileSystemState?.timeouts.monitorDcMin)} /{' '}
                  {formatMinutesShort(profileSystemState?.timeouts.standbyDcMin)}
                </strong>
              </span>
              <span className="text-[#4B5565]">·</span>
              <span>
                Game Mode:{' '}
                <strong className="font-medium text-white">
                  {formatRegSnap(profileSystemState?.gameMode)}
                </strong>
              </span>
              <span className="text-[#4B5565]">·</span>
              <span>
                Transparency:{' '}
                <strong className="font-medium text-white">
                  {formatRegSnap(profileSystemState?.transparency)}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={profileStateRefreshing || isBusy}
              onClick={onRefreshState}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${profileStateRefreshing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={onFlushDns}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
            >
              <Wifi className="h-3.5 w-3.5 text-[#7DD3FC]" aria-hidden="true" />
              Flush DNS
            </button>

            <button
              type="button"
              onClick={onMinimizeToTray}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              <ArrowDownToLine className="h-3.5 w-3.5 text-[#7DD3FC]" aria-hidden="true" />
              Minimize to Tray
            </button>
          </div>
        </div>

        {/* Baseline Restoration Row (shown whenever a pre-profile snapshot is captured) */}
        {profileBaseline && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#12161E] px-5 py-3">
            <div className="min-w-0 text-xs">
              <span className="font-semibold text-[#FBBF24]">Baseline Snapshot Saved</span>
              <span className="mx-2 text-[#4B5565]">·</span>
              <span className="font-mono text-[#CBD5E1] tabular-nums">{baselineSummaryText}</span>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={onRestoreBaseline}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#34D399]/40 bg-[#34D399]/15 px-3.5 py-1.5 text-xs font-semibold text-[#D1FAE5] whitespace-nowrap shrink-0 transition-colors hover:bg-[#34D399]/25 disabled:opacity-50"
            >
              {profileBaselineRestoring ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  Restoring Baseline...
                </>
              ) : (
                <>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Restore Baseline
                </>
              )}
            </button>
          </div>
        )}

        {/* System Tray Behavior Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs text-[#9CA7B8]">
          <div className="flex items-center gap-3 min-w-0">
            <ToggleSwitch
              checked={trayPrefs.minimizeToTrayOnClose}
              label="Keep CorePulse running in System Tray when closing window"
              onChange={onUpdateTrayPrefs}
            />
            <span className="text-[#CBD5E1]">
              Keep running in System Tray when closing window
              <span className="ml-2 text-[#788395]">
                · Right-click the tray icon anytime to switch profiles, restore baseline, or run a quick scan.
              </span>
            </span>
          </div>
          {!isDesktop && (
            <span className="font-mono text-[11px] text-[#F59E0B] whitespace-nowrap shrink-0">
              Native tray active in Windows desktop build
            </span>
          )}
        </div>
      </section>

      {/* Honest Per-Lever Execution Report */}
      {lastProfileReport && (
        <section className="rounded-xl border border-white/[0.08] bg-[#11141B] px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {lastProfileReport.status === 'applied' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34D399]" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0 text-[#F59E0B]" aria-hidden="true" />
              )}
              <div className="text-xs">
                <span className="font-semibold text-white">
                  {lastProfileReport.kind === 'baseline'
                    ? lastProfileReport.status === 'applied'
                      ? 'Original Baseline Restored'
                      : 'Baseline Restore Incomplete'
                    : lastProfileReport.status === 'applied'
                      ? `${lastProfileReport.title} Applied`
                      : lastProfileReport.status === 'partial'
                        ? `${lastProfileReport.title} Partially Applied`
                        : `${lastProfileReport.title} Failed`}
                </span>
                <span className="mx-2 text-[#4B5565]">·</span>
                <span className="font-mono text-[#9CA7B8] tabular-nums">
                  {lastProfileReport.appliedCount} applied
                  {lastProfileReport.failedCount > 0 ? ` · ${lastProfileReport.failedCount} failed` : ''}
                  {lastProfileReport.skippedCount > 0 ? ` · ${lastProfileReport.skippedCount} skipped` : ''}
                  {' · '}
                  {lastProfileReport.timestamp}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onDismissReport}
              aria-label="Dismiss execution report"
              className="cursor-pointer rounded-md p-1 text-[#788395] hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {lastProfileReport.steps.length > 0 && (
            <div className="mt-3 divide-y divide-white/[0.05] border-t border-white/[0.06]">
              {lastProfileReport.steps.map((step) => (
                <div
                  key={`${step.lever}-${step.label}`}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`font-mono text-[11px] font-semibold uppercase ${
                        step.status === 'applied'
                          ? 'text-[#34D399]'
                          : step.status === 'failed'
                            ? 'text-[#F59E0B]'
                            : 'text-[#647084]'
                      }`}
                    >
                      {step.status}
                    </span>
                    <span className="font-medium text-[#E2E8F0]">{step.label}</span>
                  </div>
                  <span className="text-[#94A3B8] truncate">{step.detail}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Per-Profile Lever Customizer Drawer (single elevation, no nested cards) */}
      {editingProfile && editingLevers && (
        <section className="rounded-xl border border-[#38BDF8]/30 bg-[#11141B] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#38BDF8]/30 bg-[#38BDF8]/10 text-[#7DD3FC]">
                <ProfileIcon iconKey={editingProfile.iconKey} className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-sm font-semibold text-white truncate">
                  Customize {editingProfile.title} Levers
                </h3>
                <p className="text-xs text-[#8B95A5] truncate">
                  Changes auto-save and apply both here and from the Windows System Tray.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onResetLevers(editingProfile.id)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset Defaults
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onApplyProfile(editingProfile.id, editingLevers)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#38BDF8] px-3.5 py-1.5 text-xs font-semibold text-[#081018] whitespace-nowrap shrink-0 transition-colors hover:bg-[#7DD3FC] disabled:opacity-50"
              >
                {profileApplying === editingProfile.id ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Applying...
                  </>
                ) : (
                  'Apply Profile'
                )}
              </button>
              <button
                type="button"
                onClick={() => setEditingProfileId(null)}
                aria-label="Close customizer"
                className="cursor-pointer rounded-lg border border-white/10 p-1.5 text-[#9CA7B8] hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="divide-y divide-white/[0.06] px-5">
            {/* Lever 1: Windows Power Plan */}
            <div className="flex flex-wrap items-center justify-between gap-4 py-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <ToggleSwitch
                  checked={editingLevers.powerPlan.enabled}
                  label="Enable Windows Power Plan switch"
                  onChange={(enabled) =>
                    onUpdateLevers(editingProfile.id, {
                      ...editingLevers,
                      powerPlan: { ...editingLevers.powerPlan, enabled },
                    })
                  }
                />
                <div>
                  <div className="text-xs font-semibold text-white">Windows Power Plan</div>
                  <div className="text-[11px] text-[#8B95A5]">
                    Switches active scheme via <span className="font-mono">powercfg /setactive</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {(['balanced', 'high-performance', 'power-saver'] as PowerPlanTarget[]).map(
                  (target) => {
                    const selected = editingLevers.powerPlan.target === target;
                    return (
                      <button
                        key={target}
                        type="button"
                        disabled={!editingLevers.powerPlan.enabled}
                        onClick={() =>
                          onUpdateLevers(editingProfile.id, {
                            ...editingLevers,
                            powerPlan: { ...editingLevers.powerPlan, target },
                          })
                        }
                        className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-40 ${
                          selected
                            ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#7DD3FC]'
                            : 'border-white/10 bg-white/[0.03] text-[#9CA7B8] hover:text-white'
                        }`}
                      >
                        {POWER_PLAN_LABELS[target]}
                      </button>
                    );
                  }
                )}
              </div>
            </div>

            {/* Lever 2: Display & Sleep Timeouts */}
            <div className="flex flex-wrap items-center justify-between gap-4 py-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <ToggleSwitch
                  checked={editingLevers.displaySleep.enabled}
                  label="Enable Display and Sleep timeout overrides"
                  onChange={(enabled) =>
                    onUpdateLevers(editingProfile.id, {
                      ...editingLevers,
                      displaySleep: { ...editingLevers.displaySleep, enabled },
                    })
                  }
                />
                <div>
                  <div className="text-xs font-semibold text-white">Display &amp; PC Sleep Timeouts</div>
                  <div className="text-[11px] text-[#8B95A5]">
                    Sets AC (Plugged In) and DC (On Battery) timers on the active scheme
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(
                  [
                    ['monitorAcMin', 'Display AC'],
                    ['standbyAcMin', 'Sleep AC'],
                    ['monitorDcMin', 'Display DC'],
                    ['standbyDcMin', 'Sleep DC'],
                  ] as const
                ).map(([field, label]) => (
                  <label key={field} className="flex flex-col gap-1 text-[11px] text-[#8B95A5]">
                    <span>{label}</span>
                    <select
                      disabled={!editingLevers.displaySleep.enabled}
                      value={editingLevers.displaySleep[field]}
                      onChange={(e) =>
                        onUpdateLevers(editingProfile.id, {
                          ...editingLevers,
                          displaySleep: {
                            ...editingLevers.displaySleep,
                            [field]: Number(e.target.value),
                          },
                        })
                      }
                      className="rounded-lg border border-white/10 bg-[#161920] px-2 py-1 font-mono text-xs text-white tabular-nums focus:border-[#38BDF8] focus:outline-none disabled:opacity-40"
                    >
                      {TIMEOUT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </div>

            {/* Lever 3: Windows Game Mode */}
            <div className="flex flex-wrap items-center justify-between gap-4 py-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <ToggleSwitch
                  checked={editingLevers.gameMode.enabled}
                  label="Enable Windows Game Mode lever"
                  onChange={(enabled) =>
                    onUpdateLevers(editingProfile.id, {
                      ...editingLevers,
                      gameMode: { ...editingLevers.gameMode, enabled },
                    })
                  }
                />
                <div>
                  <div className="text-xs font-semibold text-white">Windows Game Mode</div>
                  <div className="text-[11px] text-[#8B95A5]">
                    Writes <span className="font-mono">HKCU\Software\Microsoft\GameBar\AutoGameModeEnabled</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {[
                  { val: true, label: 'Enable' },
                  { val: false, label: 'Disable' },
                ].map((opt) => (
                  <button
                    key={String(opt.val)}
                    type="button"
                    disabled={!editingLevers.gameMode.enabled}
                    onClick={() =>
                      onUpdateLevers(editingProfile.id, {
                        ...editingLevers,
                        gameMode: { ...editingLevers.gameMode, value: opt.val },
                      })
                    }
                    className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-40 ${
                      editingLevers.gameMode.value === opt.val
                        ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#7DD3FC]'
                        : 'border-white/10 bg-white/[0.03] text-[#9CA7B8] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Lever 4: Visual Transparency Effects */}
            <div className="flex flex-wrap items-center justify-between gap-4 py-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <ToggleSwitch
                  checked={editingLevers.transparency.enabled}
                  label="Enable Windows Visual Transparency lever"
                  onChange={(enabled) =>
                    onUpdateLevers(editingProfile.id, {
                      ...editingLevers,
                      transparency: { ...editingLevers.transparency, enabled },
                    })
                  }
                />
                <div>
                  <div className="text-xs font-semibold text-white">Visual Transparency Effects</div>
                  <div className="text-[11px] text-[#8B95A5]">
                    Writes <span className="font-mono">HKCU\...\Themes\Personalize\EnableTransparency</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {[
                  { val: true, label: 'Enable' },
                  { val: false, label: 'Disable' },
                ].map((opt) => (
                  <button
                    key={String(opt.val)}
                    type="button"
                    disabled={!editingLevers.transparency.enabled}
                    onClick={() =>
                      onUpdateLevers(editingProfile.id, {
                        ...editingLevers,
                        transparency: { ...editingLevers.transparency, value: opt.val },
                      })
                    }
                    className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors disabled:opacity-40 ${
                      editingLevers.transparency.value === opt.val
                        ? 'border-[#38BDF8]/50 bg-[#38BDF8]/15 text-[#7DD3FC]'
                        : 'border-white/10 bg-white/[0.03] text-[#9CA7B8] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Lever 5: One-shot DNS Flush */}
            <div className="flex flex-wrap items-center justify-between gap-4 py-3.5">
              <div className="flex items-center gap-3 min-w-0">
                <ToggleSwitch
                  checked={editingLevers.flushDns.enabled}
                  label="Flush DNS resolver cache when activating profile"
                  onChange={(enabled) =>
                    onUpdateLevers(editingProfile.id, {
                      ...editingLevers,
                      flushDns: { enabled },
                    })
                  }
                />
                <div>
                  <div className="text-xs font-semibold text-white">Flush DNS Resolver Cache</div>
                  <div className="text-[11px] text-[#8B95A5]">
                    Runs <span className="font-mono">ipconfig /flushdns</span> on activation · One-shot (cannot be undone)
                  </div>
                </div>
              </div>

              <span className="font-mono text-xs text-[#8B95A5]">
                {editingLevers.flushDns.enabled ? 'Will flush on activate' : 'Skipped'}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* 6 Activity Profile Cards (3x2 Grid) */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {PERFORMANCE_PROFILES.map((profile) => {
          const levers = customProfileLevers[profile.id] || profile.defaultLevers;
          const isActive = activeProfile === profile.id;
          const isApplying = profileApplying === profile.id;
          const isEditing = editingProfileId === profile.id;
          const customized = isCustomized(levers, profile.defaultLevers);
          const summaryItems = summarizeLevers(levers);

          return (
            <div
              key={profile.id}
              className={`flex flex-col justify-between rounded-xl border p-5 transition-colors ${
                isActive
                  ? 'border-[#38BDF8]/45 bg-[#171E29]'
                  : isEditing
                    ? 'border-[#38BDF8]/30 bg-[#161B24]'
                    : 'border-white/[0.08] bg-[#161920] hover:border-white/[0.15]'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                        isActive
                          ? 'border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#7DD3FC]'
                          : 'border-white/10 bg-white/[0.04] text-[#CBD5E1]'
                      }`}
                    >
                      <ProfileIcon iconKey={profile.iconKey} className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display text-sm font-semibold text-white truncate">
                        {profile.title}
                      </h3>
                      <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] tabular-nums">
                        {isActive ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-[#34D399]">
                            <Check className="h-3 w-3" aria-hidden="true" />
                            Active
                          </span>
                        ) : (
                          <span className="text-[#788395]">
                            {summaryItems.length} lever{summaryItems.length === 1 ? '' : 's'}
                          </span>
                        )}
                        {customized && (
                          <>
                            <span className="text-[#4B5565]">·</span>
                            <span className="text-[#7DD3FC]">Customized</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <p className="mt-3 text-xs leading-relaxed text-[#9CA7B8]">{profile.tagline}</p>

                <div className="mt-4 border-t border-white/[0.06] pt-3">
                  <div className="font-mono text-[11px] leading-relaxed text-[#CBD5E1] tabular-nums">
                    {summaryItems.length > 0
                      ? summaryItems.join(' · ')
                      : 'All levers toggled off — customize to enable'}
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  disabled={isBusy || summaryItems.length === 0}
                  onClick={() => onApplyProfile(profile.id)}
                  className={`flex-1 inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50 ${
                    isActive
                      ? 'border border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#7DD3FC] hover:bg-[#38BDF8]/25'
                      : 'bg-[#38BDF8] text-[#081018] hover:bg-[#7DD3FC]'
                  }`}
                >
                  {isApplying ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Applying...
                    </>
                  ) : isActive ? (
                    'Re-apply Profile'
                  ) : (
                    'Activate'
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setEditingProfileId(isEditing ? null : profile.id)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isEditing
                      ? 'border-[#38BDF8]/45 bg-[#38BDF8]/15 text-[#7DD3FC]'
                      : 'border-white/10 bg-white/[0.04] text-[#CBD5E1] hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  Customize
                </button>
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
