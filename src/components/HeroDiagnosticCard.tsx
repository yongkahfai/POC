import { useState } from 'react';
import {
  CheckCircle2,
  Gauge,
  RefreshCw,
  ShieldCheck,
  Wand2,
  Wrench,
} from 'lucide-react';
import { HERO_ILLUSTRATION_SRC } from '../data/diagnosticsData';
import { formatStorageMB } from '../hooks/usePerformanceStore';
import { ScanPhase } from '../types/performance';

interface HeroDiagnosticCardProps {
  scanPhase: ScanPhase;
  scanProgress: number;
  currentScanLabel: string;
  filesScanned: number;
  fixProgress: number;
  currentFixLabel: string;
  totalUnresolved: number;
  totalSelected: number;
  reclaimableMB: number;
  lastResolvedSummary: { fixedCount: number; reclaimedMB: number };
  onStartScan: () => void;
  onCancelScan: () => void;
  onRunRepair: () => void;
}

export function HeroDiagnosticCard({
  scanPhase,
  scanProgress,
  currentScanLabel,
  filesScanned,
  fixProgress,
  currentFixLabel,
  totalUnresolved,
  totalSelected,
  reclaimableMB,
  lastResolvedSummary,
  onStartScan,
  onCancelScan,
  onRunRepair,
}: HeroDiagnosticCardProps) {
  const [imgError, setImgError] = useState(false);

  return (
    <section
      aria-label="PC Diagnostic Center"
      className="rounded-xl border border-white/[0.08] bg-[#1E1F23] p-5"
    >
      {/* Deep navy hero banner matching reference layout */}
      <div className="relative overflow-hidden rounded-xl bg-gradient-to-r from-[#0A1838] via-[#0D214D] to-[#112B63] p-6 sm:p-7">
        <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-12">
          {/* Left visual slot: Generated Fluent diagnostic illustration */}
          <div className="md:col-span-5">
            <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-[#0A1838]">
              {!imgError ? (
                <img
                  src={HERO_ILLUSTRATION_SRC}
                  alt="CorePulse Windows diagnostic dashboard illustration"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-gradient-to-br from-[#0F2454] to-[#0A1838] p-4 text-center">
                  <Gauge className="h-10 w-10 text-[#9CC7FF]" />
                  <span className="font-display text-sm font-semibold text-white">
                    CorePulse Diagnostics
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Right status & primary CTA slot */}
          <div className="md:col-span-7 flex flex-col justify-center">
            {scanPhase === 'idle' && (
              <>
                <h1 className="font-display text-2xl font-semibold text-white sm:text-[26px] leading-snug">
                  How&apos;s your PC running?
                </h1>
                <p className="mt-2.5 max-w-md text-sm leading-relaxed text-[#CBD5E1]">
                  Is it slow, vulnerable or showing errors? Scan now to find and
                  fix issues with CorePulse Smart Performance.
                </p>
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={onStartScan}
                    className="cursor-pointer rounded-full bg-[#9CC7FF] px-6 py-2.5 text-sm font-semibold text-[#0F172A] whitespace-nowrap shrink-0 transition-all duration-150 hover:bg-[#B4D5FF] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  >
                    Scan now
                  </button>
                </div>
              </>
            )}

            {scanPhase === 'scanning' && (
              <>
                <h1 className="font-display text-2xl font-semibold text-white leading-snug">
                  Scanning your PC...
                </h1>
                <p className="mt-2 text-sm text-[#CBD5E1]">
                  Checking <span className="font-medium text-white">{currentScanLabel}</span>
                </p>

                <div className="mt-4 w-full max-w-md">
                  <div className="flex items-center justify-between text-xs text-[#94A3B8] font-mono tabular-nums">
                    <span>{filesScanned.toLocaleString()} items inspected</span>
                    <span>{scanProgress}%</span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full rounded-full bg-[#9CC7FF] transition-transform duration-200 origin-left"
                      style={{ transform: `scaleX(${Math.max(0.04, scanProgress / 100)})` }}
                    />
                  </div>
                </div>

                <div className="mt-5">
                  <button
                    type="button"
                    onClick={onCancelScan}
                    className="cursor-pointer rounded-full border border-white/25 bg-white/5 px-5 py-2 text-sm font-medium text-white whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  >
                    Cancel scan
                  </button>
                </div>
              </>
            )}

            {scanPhase === 'results' && (
              <>
                <h1 className="font-display text-2xl font-semibold text-white leading-snug tabular-nums">
                  {totalUnresolved} {totalUnresolved === 1 ? 'issue' : 'issues'} found on your PC
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-[#CBD5E1] tabular-nums">
                  {reclaimableMB > 0
                    ? `Up to ${formatStorageMB(reclaimableMB)} can be safely reclaimed alongside stability, network, and security fixes.`
                    : 'Review the detected optimization and security items below to tune your Windows system.'}
                </p>
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={onRunRepair}
                    className="cursor-pointer inline-flex items-center gap-2 rounded-full bg-[#9CC7FF] px-6 py-2.5 text-sm font-semibold text-[#0F172A] whitespace-nowrap shrink-0 transition-all duration-150 hover:bg-[#B4D5FF] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white tabular-nums"
                  >
                    <Wrench className="h-4 w-4" />
                    {totalSelected === totalUnresolved
                      ? `Fix all issues (${totalSelected})`
                      : `Fix selected (${totalSelected})`}
                  </button>
                  <button
                    type="button"
                    onClick={onStartScan}
                    className="cursor-pointer inline-flex items-center gap-1.5 rounded-full border border-white/25 px-4 py-2.5 text-sm font-medium text-white whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Rescan
                  </button>
                </div>
              </>
            )}

            {scanPhase === 'fixing' && (
              <>
                <h1 className="font-display text-2xl font-semibold text-white leading-snug">
                  Repairing selected issues...
                </h1>
                <p className="mt-2 text-sm text-[#CBD5E1] truncate max-w-md">
                  Applying fix: <span className="font-medium text-white">{currentFixLabel}</span>
                </p>

                <div className="mt-4 w-full max-w-md">
                  <div className="flex items-center justify-between text-xs text-[#94A3B8] font-mono tabular-nums">
                    <span>Creating restore point & cleaning</span>
                    <span>{fixProgress}%</span>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full rounded-full bg-[#22C55E] transition-transform duration-150 origin-left"
                      style={{ transform: `scaleX(${Math.max(0.05, fixProgress / 100)})` }}
                    />
                  </div>
                </div>
              </>
            )}

            {scanPhase === 'healthy' && (
              <>
                <div className="flex items-center gap-2 text-sm font-medium text-[#4ADE80]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>System optimized</span>
                </div>
                <h1 className="mt-1.5 font-display text-2xl font-semibold text-white leading-snug">
                  Your PC is running at peak health
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-[#CBD5E1] tabular-nums">
                  Resolved {lastResolvedSummary.fixedCount} items
                  {lastResolvedSummary.reclaimedMB > 0
                    ? ` and reclaimed ${formatStorageMB(lastResolvedSummary.reclaimedMB)} of storage.`
                    : ' across performance, network, and security.'}
                </p>
                <div className="mt-5">
                  <button
                    type="button"
                    onClick={onStartScan}
                    className="cursor-pointer inline-flex items-center gap-2 rounded-full bg-[#9CC7FF] px-6 py-2.5 text-sm font-semibold text-[#0F172A] whitespace-nowrap shrink-0 transition-all duration-150 hover:bg-[#B4D5FF] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  >
                    <RefreshCw className="h-4 w-4" />
                    Run new scan
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Three value pillars beneath hero banner matching reference layout */}
      <div className="mt-5 grid grid-cols-1 divide-y divide-white/[0.08] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="flex flex-col items-center px-4 py-3 text-center">
          <Wand2 className="h-5 w-5 text-[#9CC7FF]" aria-hidden="true" />
          <h2 className="mt-2 font-display text-sm font-semibold text-white">
            Automated
          </h2>
          <p className="mt-1 max-w-[200px] text-xs leading-relaxed text-[#A1A8B3]">
            Automatic or manual scans keep your PC optimized
          </p>
        </div>

        <div className="flex flex-col items-center px-4 py-3 text-center">
          <Gauge className="h-5 w-5 text-[#9CC7FF]" aria-hidden="true" />
          <h2 className="mt-2 font-display text-sm font-semibold text-white">
            Proactive
          </h2>
          <p className="mt-1 max-w-[200px] text-xs leading-relaxed text-[#A1A8B3]">
            Keep your PC at peak performance
          </p>
        </div>

        <div className="flex flex-col items-center px-4 py-3 text-center">
          <ShieldCheck className="h-5 w-5 text-[#9CC7FF]" aria-hidden="true" />
          <h2 className="mt-2 font-display text-sm font-semibold text-white">
            Effective
          </h2>
          <p className="mt-1 max-w-[200px] text-xs leading-relaxed text-[#A1A8B3]">
            24/7 protection with advanced technology
          </p>
        </div>
      </div>
    </section>
  );
}
