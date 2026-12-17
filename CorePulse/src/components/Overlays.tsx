import {
  Check,
  CheckCircle2,
  Clock,
  Info,
  Lock,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { APP_ICON_SRC } from '../data/diagnosticsData';
import { formatStorageMB } from '../hooks/usePerformanceStore';
import { ScanHistoryEntry, ToastMessage } from '../types/performance';

interface ScanHistoryDrawerProps {
  open: boolean;
  history: ScanHistoryEntry[];
  onClose: () => void;
  onClearHistory: () => void;
  onRunScanNow: () => void;
}

export function ScanHistoryDrawer({
  open,
  history,
  onClose,
  onClearHistory,
  onRunScanNow,
}: ScanHistoryDrawerProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="history-drawer-title"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-md flex-col border-l border-white/15 bg-[#1B1C20] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2
              id="history-drawer-title"
              className="font-display text-base font-semibold text-white"
            >
              Scan &amp; Repair History
            </h2>
            <p className="mt-0.5 text-xs text-[#8B93A1]">
              Stored locally on this device
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scan history"
            className="cursor-pointer rounded-lg p-1.5 text-[#A1A8B3] transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {history.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-white/10 bg-[#16171B] px-6 py-12 text-center">
              <Clock className="h-8 w-8 text-[#6B7280]" />
              <h3 className="mt-3 font-display text-sm font-semibold text-white">
                No scans logged yet
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[#8B93A1]">
                Run your first PC diagnostic scan to record findings, repairs,
                and storage reclaimed over time.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRunScanNow();
                }}
                className="mt-5 cursor-pointer rounded-full bg-[#9CC7FF] px-5 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#B4D5FF]"
              >
                Run first scan
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {history.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-lg border border-white/12 bg-[#16171B] p-4"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-white">
                      {entry.trigger}
                    </span>
                    <span className="font-mono text-[#8B93A1] tabular-nums">
                      {entry.timestamp}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-[#A1A8B3] tabular-nums">
                    <span>{entry.issuesFound} found</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.issuesFixed} fixed</span>
                    {entry.reclaimedMB > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatStorageMB(entry.reclaimedMB)}</span>
                      </>
                    )}
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 text-xs">
                    {entry.status === 'Resolved' ? (
                      <span className="inline-flex items-center gap-1 text-[#4ADE80]">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Resolved
                      </span>
                    ) : (
                      <span className="text-[#FBBF24]">Attention needed</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {history.length > 0 && (
          <div className="border-t border-white/10 px-6 py-3.5 flex justify-end">
            <button
              type="button"
              onClick={onClearHistory}
              className="cursor-pointer inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A8B3] transition-colors hover:text-[#F87171]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear history
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

interface AboutPrivacyModalProps {
  open: boolean;
  onClose: () => void;
}

export function AboutPrivacyModal({ open, onClose }: AboutPrivacyModalProps) {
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
        className="w-full max-w-lg rounded-xl border border-white/15 bg-[#1E1F23] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <img
              src={APP_ICON_SRC}
              alt="CorePulse Smart Performance app icon"
              referrerPolicy="no-referrer"
              className="h-12 w-12 rounded-xl border border-white/15 object-cover shrink-0"
            />
            <div>
              <h2
                id="about-modal-title"
                className="font-display text-lg font-semibold text-white"
              >
                CorePulse Smart Performance
              </h2>
              <p className="text-xs font-mono text-[#8B93A1] tabular-nums">
                Version 1.0.0 · Free Windows Utility
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close about dialog"
            className="cursor-pointer rounded-lg p-1.5 text-[#A1A8B3] transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-3.5 text-sm leading-relaxed text-[#CBD5E1]">
          <div className="rounded-lg border border-white/10 bg-[#191A1E] p-4">
            <div className="flex items-center gap-2 font-display text-sm font-semibold text-white">
              <Lock className="h-4 w-4 text-[#9CC7FF]" />
              <span>100% Local Privacy Guarantee</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#A1A8B3]">
              CorePulse Smart Performance runs entirely on your Windows device.
              Zero personal files, system logs, hardware identifiers, or usage
              analytics are ever collected or transmitted over the internet.
            </p>
          </div>

          <div className="rounded-lg border border-white/10 bg-[#191A1E] p-4">
            <div className="flex items-center gap-2 font-display text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-[#4ADE80]" />
              <span>User-Controlled System Maintenance</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#A1A8B3]">
              Every cleanup and optimization action—including temporary folder
              removal, Recycle Bin clearing, DNS cache flushing, and user
              startup toggles—requires your explicit selection and confirmation.
              Locked system files and protected OS processes are always skipped
              safely.
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between gap-4 border-t border-white/10 pt-4 text-xs text-[#8B93A1]">
          <span>Free software · No subscriptions or ads</span>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-full bg-[#9CC7FF] px-5 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#B4D5FF]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

interface ToastBannerProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function ToastBanner({ toast, onDismiss }: ToastBannerProps) {
  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex max-w-sm items-center gap-3 rounded-lg border border-white/15 bg-[#23262E] px-4 py-3 text-sm text-white shadow-xl"
    >
      {toast.tone === 'success' ? (
        <Check className="h-4 w-4 shrink-0 text-[#4ADE80]" />
      ) : (
        <Info className="h-4 w-4 shrink-0 text-[#9CC7FF]" />
      )}
      <span className="text-xs leading-snug text-[#F3F4F6]">{toast.text}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="ml-auto cursor-pointer rounded p-0.5 text-[#8B93A1] hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
