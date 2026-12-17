import { useEffect } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Info,
  ShieldCheck,
  X,
} from 'lucide-react';
import { APP_ICON_SRC } from '../data/diagnosticsData';
import { formatStorageMB } from '../hooks/usePerformanceStore';
import {
  PendingConfirmation,
  ScanHistoryEntry,
  ScheduledScanHistoryEntry,
  ToastNotice,
} from '../types/performance';

function useEscapeClose(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
}

interface ConfirmActionModalProps {
  confirmation: PendingConfirmation | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmActionModal({
  confirmation,
  onConfirm,
  onCancel,
}: ConfirmActionModalProps) {
  useEscapeClose(Boolean(confirmation), onCancel);
  if (!confirmation) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#161920] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertTriangle
              className={`h-5 w-5 shrink-0 ${
                confirmation.destructive ? 'text-[#FBBF24]' : 'text-[#7DD3FC]'
              }`}
              aria-hidden="true"
            />
            <h2
              id="confirm-modal-title"
              className="font-display text-base font-semibold text-white"
            >
              {confirmation.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel action"
            className="cursor-pointer rounded-md p-1.5 text-[#94A3B8] hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-[#A3B0C2]">
          {confirmation.description}
        </p>

        {confirmation.details.length > 0 && (
          <ul className="mt-4 max-h-44 overflow-y-auto space-y-1.5 rounded-xl border border-white/[0.08] bg-[#11141B] p-3.5 font-mono text-[11px] text-[#CBD5E1]">
            {confirmation.details.map((line) => (
              <li key={line} className="break-all">
                • {line}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="cursor-pointer rounded-lg border border-white/12 bg-[#1D212B] px-4 py-2 text-xs font-semibold text-[#CBD5E1] transition-colors hover:bg-[#252B39] hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`cursor-pointer rounded-lg px-4 py-2 text-xs font-semibold text-white transition-colors ${
              confirmation.destructive
                ? 'bg-[#DC2626] hover:bg-[#EF4444]'
                : 'bg-[#2563EB] hover:bg-[#3B82F6]'
            }`}
          >
            {confirmation.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

interface HistoryModalProps {
  open: boolean;
  onClose: () => void;
  history: ScanHistoryEntry[];
  scheduledHistory: ScheduledScanHistoryEntry[];
}

export function HistoryModal({
  open,
  onClose,
  history,
  scheduledHistory,
}: HistoryModalProps) {
  useEscapeClose(open, onClose);
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="history-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-white/15 bg-[#161920] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Clock className="h-5 w-5 text-[#7DD3FC]" aria-hidden="true" />
            <h2
              id="history-modal-title"
              className="font-display text-base font-semibold text-white"
            >
              Scan &amp; Maintenance History
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scan history"
            className="cursor-pointer rounded-md p-1.5 text-[#94A3B8] hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[460px] overflow-y-auto px-6 py-4 space-y-5">
          {scheduledHistory.length > 0 && (
            <div>
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[#7DD3FC]">
                <CalendarClock className="h-3.5 w-3.5" />
                Scheduled Background Runs (Task Scheduler)
              </div>
              <div className="space-y-2">
                {scheduledHistory.map((item, idx) => (
                  <div
                    key={`${item.timestamp}-${idx}`}
                    className="rounded-xl border border-white/[0.08] bg-[#11141B] px-4 py-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[#CBD5E1]">
                        {new Date(item.timestamp).toLocaleString()}
                      </span>
                      <span className="font-mono text-[11px] text-[#7DD3FC]">
                        {item.status}
                      </span>
                    </div>
                    <p className="mt-1 text-[#94A3B8]">{item.note}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="mb-2 text-xs font-semibold text-[#CBD5E1]">
              Interactive Session Scans
            </div>
            {history.length === 0 ? (
              <div className="rounded-xl border border-white/[0.08] bg-[#11141B] px-4 py-8 text-center text-xs text-[#8B95A5]">
                No scans recorded yet. Run a PC Scan from Health Overview to log
                your first diagnostic pass.
              </div>
            ) : (
              <div className="space-y-2.5">
                {history.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#11141B] px-4 py-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-white">
                          {entry.timestamp}
                        </span>
                        <span className="font-mono text-[11px] text-[#7DD3FC]">
                          {entry.mode}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-[#94A3B8]">
                        Found {entry.issuesFound} · Fixed {entry.issuesFixed} ·
                        Duration {entry.durationSec}s
                      </div>
                    </div>
                    <div className="text-right font-mono text-xs font-semibold text-[#34D399] tabular-nums">
                      {entry.spaceReclaimedMB > 0
                        ? `+${formatStorageMB(entry.spaceReclaimedMB)}`
                        : '0 MB'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface AboutModalProps {
  open: boolean;
  onClose: () => void;
}

export function AboutModal({ open, onClose }: AboutModalProps) {
  useEscapeClose(open, onClose);
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="about-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-white/15 bg-[#161920] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <img
              src={APP_ICON_SRC}
              alt="CorePulse icon"
              referrerPolicy="no-referrer"
              className="h-11 w-11 rounded-xl border border-white/15 object-cover"
            />
            <div>
              <h2
                id="about-modal-title"
                className="font-display text-base font-bold text-white"
              >
                CorePulse Smart Performance
              </h2>
              <p className="font-mono text-xs text-[#8B95A5]">
                Version 1.0.0 · 100% Free Windows Utility
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close about dialog"
            className="cursor-pointer rounded-md p-1.5 text-[#94A3B8] hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-4 text-xs leading-relaxed text-[#A3B0C2]">
          CorePulse Smart Performance runs 100% locally on your Windows PC using
          native OS APIs (Node filesystem APIs, Windows Task Scheduler XML,
          StartupApproved\Run, PowerCfg, and WMI battery telemetry) with zero
          telemetry, zero accounts, and zero outbound network requests on launch.
        </p>

        <div className="mt-4 rounded-xl border border-white/[0.08] bg-[#11141B] p-4 space-y-2 text-xs text-[#CBD5E1]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#34D399] shrink-0" />
            <span>Zero subscriptions, ads, or external font/CDN requests</span>
          </div>
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 text-[#7DD3FC] shrink-0" />
            <span>Explicit pre-delete confirmations &amp; reversible StartupApproved toggles</span>
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#3B82F6]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

interface ToastStackProps {
  toasts: ToastNotice[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed right-5 bottom-5 z-50 flex flex-col gap-2"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium shadow-xl ${
            toast.tone === 'success'
              ? 'border-[#34D399]/35 bg-[#122620] text-[#D1FAE5]'
              : toast.tone === 'warning'
                ? 'border-[#F59E0B]/40 bg-[#271F11] text-[#FEF3C7]'
                : 'border-white/15 bg-[#191E28] text-[#F1F5F9]'
          }`}
        >
          {toast.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34D399]" />
          ) : toast.tone === 'warning' ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#F59E0B]" />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-[#7DD3FC]" />
          )}
          <span className="flex-1 leading-snug">{toast.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="cursor-pointer rounded p-0.5 text-white/60 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
