import { CheckCircle2, History, Power, RotateCcw, Trash2 } from 'lucide-react';
import { StartupApp, UndoLogEntry } from '../types/performance';

interface StartupUndoWorkspaceProps {
  startupApps: StartupApp[];
  undoLog: UndoLogEntry[];
  onToggleStartupApp: (appId: string) => void;
  onUndoAction: (entryId: string) => void;
  onClearUndoLog: () => void;
}

export function StartupUndoWorkspace({
  startupApps,
  undoLog,
  onToggleStartupApp,
  onUndoAction,
  onClearUndoLog,
}: StartupUndoWorkspaceProps) {
  const enabledCount = startupApps.filter((a) => a.enabled).length;
  const disabledCount = startupApps.filter((a) => !a.enabled).length;

  return (
    <div className="space-y-6">
      {/* Startup Manager (Fix 9: Uses StartupApproved\Run, never deletes from HKCU\Run, never fabricates impact/delay) */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#161920] p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[#7DD3FC]">
              <Power className="h-4 w-4" aria-hidden="true" />
              <span>Windows StartupApproved\Run (Task Manager Native)</span>
            </div>
            <h2 className="mt-1 font-display text-xl font-semibold text-white">
              Startup Manager
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
              Toggling an entry updates Windows&apos; native{' '}
              <span className="font-mono text-[#CBD5E1]">
                Explorer\StartupApproved\Run
              </span>{' '}
              state without deleting your{' '}
              <span className="font-mono text-[#CBD5E1]">HKCU\Run</span>{' '}
              entries, keeping Task Manager and CorePulse in sync.
            </p>
          </div>

          <div className="flex items-center gap-4 rounded-xl border border-white/10 bg-[#11141B] px-4 py-3 shrink-0">
            <div>
              <div className="text-[11px] text-[#788395]">Enabled</div>
              <div className="font-mono text-sm font-semibold text-white tabular-nums">
                {enabledCount}
              </div>
            </div>
            <div className="h-7 w-px bg-white/10" aria-hidden="true" />
            <div>
              <div className="text-[11px] text-[#788395]">Disabled</div>
              <div className="font-mono text-sm font-semibold text-[#7DD3FC] tabular-nums">
                {disabledCount}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-5 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#12151C]">
          {startupApps.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-[#8B95A5]">
              No user-level Windows startup entries were found in HKCU\Run.
            </div>
          ) : (
            <table className="w-full min-w-[580px] text-left text-xs">
              <thead className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#788395]">
                <tr>
                  <th className="px-4 py-3 font-medium">Application</th>
                  <th className="px-4 py-3 font-medium">Source</th>
                  <th className="px-4 py-3 font-medium">Impact</th>
                  <th className="px-4 py-3 font-medium text-right">
                    Measured Delay
                  </th>
                  <th className="px-4 py-3 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {startupApps.map((app) => (
                  <tr
                    key={app.id}
                    className="transition-colors hover:bg-white/[0.02]"
                  >
                    <td className="px-4 py-3">
                      <div className="font-medium text-white">{app.name}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#788395] max-w-[320px] truncate">
                        {app.command || app.publisher}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[#CBD5E1]">{app.category}</td>
                    <td className="px-4 py-3">
                      {app.impact ? (
                        <span
                          className={`font-medium ${
                            app.impact === 'High'
                              ? 'text-[#F87171]'
                              : app.impact === 'Medium'
                                ? 'text-[#FBBF24]'
                                : 'text-[#34D399]'
                          }`}
                        >
                          {app.impact}
                        </span>
                      ) : (
                        <span className="text-[#788395]">Not measured</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[#94A3B8] tabular-nums">
                      {app.delaySeconds !== null
                        ? `+${app.delaySeconds.toFixed(1)}s`
                        : '—'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={app.enabled}
                        aria-label={`Toggle ${app.name} at startup`}
                        onClick={() => onToggleStartupApp(app.id)}
                        className={`relative inline-flex h-5 w-10 cursor-pointer items-center rounded-full transition-colors ${
                          app.enabled ? 'bg-[#2563EB]' : 'bg-[#2B3140]'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            app.enabled ? 'translate-x-5' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Safe Undo & Restore Log */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#161920] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[#7DD3FC]">
              <History className="h-4 w-4" aria-hidden="true" />
              <span>Reversible Audit Trail</span>
            </div>
            <h2 className="mt-1 font-display text-lg font-semibold text-white">
              Safe Undo &amp; Restore Log
            </h2>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Revert startup toggles, power profile switches, or removed
              orphaned HKCU\Run registry keys with a single click.
            </p>
          </div>

          {undoLog.length > 0 && (
            <button
              type="button"
              onClick={onClearUndoLog}
              className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#1D212B] px-3 py-1.5 text-xs font-medium text-[#94A3B8] transition-colors hover:text-[#FCA5A5]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Log
            </button>
          )}
        </div>

        <div className="mt-5 space-y-2.5">
          {undoLog.length === 0 ? (
            <div className="rounded-xl border border-white/[0.07] bg-[#12151C] px-6 py-10 text-center text-xs text-[#8B95A5]">
              No changes recorded yet. Actions you take across Profiles,
              Startup, Diagnostics, or Storage Hunter will appear here.
            </div>
          ) : (
            undoLog.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-col gap-3 rounded-xl border border-white/[0.08] bg-[#12151C] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className="font-medium text-sm text-white truncate">
                      {entry.title}
                    </span>
                    <span className="font-mono text-[11px] text-[#788395] shrink-0 tabular-nums">
                      {entry.timestamp}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-[#94A3B8]">
                    {entry.detail}
                  </p>
                </div>

                <div className="shrink-0">
                  {entry.undone ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-[#34D399]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Restored
                    </span>
                  ) : entry.canUndo ? (
                    <button
                      type="button"
                      onClick={() => onUndoAction(entry.id)}
                      className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-[#7DD3FC]/35 bg-[#7DD3FC]/10 px-3 py-1.5 text-xs font-semibold text-[#7DD3FC] whitespace-nowrap transition-colors hover:bg-[#7DD3FC]/20"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Undo
                    </button>
                  ) : (
                    <span className="text-[11px] text-[#64748B]">Logged</span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
