import { useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Database,
  Gauge,
  Globe,
  Lock,
  MinusCircle,
  MousePointerClick,
  SearchX,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wifi,
} from 'lucide-react';
import { CATEGORY_META } from '../data/diagnosticsData';
import { CategorySummary } from '../hooks/usePerformanceStore';
import {
  CategoryId,
  DiagnosticModule,
  ScanPhase,
} from '../types/performance';

interface ResultsOverviewTabProps {
  scanPhase: ScanPhase;
  modules: DiagnosticModule[];
  byCategorySummary: Record<CategoryId, CategorySummary>;
  onToggleFinding: (moduleId: string, findingId: string) => void;
  onFixSingleModule: (findingIds: string[]) => void;
}

function renderModuleIcon(iconKey: string, toneClass: string) {
  const cls = `h-[18px] w-[18px] shrink-0 ${toneClass}`;
  switch (iconKey) {
    case 'trash':
      return <Trash2 className={cls} aria-hidden="true" />;
    case 'mouse':
      return <MousePointerClick className={cls} aria-hidden="true" />;
    case 'settings':
      return <Settings className={cls} aria-hidden="true" />;
    case 'alert':
      return <AlertTriangle className={cls} aria-hidden="true" />;
    case 'database':
      return <Database className={cls} aria-hidden="true" />;
    case 'globe':
      return <Globe className={cls} aria-hidden="true" />;
    case 'gauge':
      return <Gauge className={cls} aria-hidden="true" />;
    case 'wifi':
      return <Wifi className={cls} aria-hidden="true" />;
    case 'activity':
      return <Activity className={cls} aria-hidden="true" />;
    case 'shield-alert':
      return <ShieldAlert className={cls} aria-hidden="true" />;
    case 'search-alert':
      return <SearchX className={cls} aria-hidden="true" />;
    case 'lock':
      return <Lock className={cls} aria-hidden="true" />;
    case 'shield-check':
      return <ShieldCheck className={cls} aria-hidden="true" />;
    default:
      return <Settings className={cls} aria-hidden="true" />;
  }
}

export function ResultsOverviewTab({
  scanPhase,
  modules,
  byCategorySummary,
  onToggleFinding,
  onFixSingleModule,
}: ResultsOverviewTabProps) {
  const [expandedModules, setExpandedModules] = useState<Record<string, boolean>>({});
  const categories: CategoryId[] = ['performance', 'internet', 'protection'];

  const toggleExpanded = (moduleId: string, currentlyOpen: boolean) => {
    setExpandedModules((prev) => ({
      ...prev,
      [moduleId]: !currentlyOpen,
    }));
  };

  return (
    <div className="space-y-6">
      {categories.map((catId) => {
        const meta = CATEGORY_META[catId];
        const catModules = modules.filter((m) => m.category === catId);
        const summary = byCategorySummary[catId];

        let categoryStatusLabel = 'Ready to scan';
        let categoryStatusTone = 'text-[#8B95A5]';

        if (scanPhase === 'scanning') {
          categoryStatusLabel = 'Scanning...';
          categoryStatusTone = 'text-[#7DD3FC]';
        } else if (summary.status === 'attention') {
          categoryStatusLabel = `${summary.unresolvedFindings} ${
            summary.unresolvedFindings === 1 ? 'finding' : 'findings'
          }`;
          categoryStatusTone = 'text-[#FBBF24]';
        } else if (summary.status === 'all-clear') {
          categoryStatusLabel = 'All scanned checks passed';
          categoryStatusTone = 'text-[#34D399]';
        } else if (summary.status === 'unavailable') {
          categoryStatusLabel = 'Status unavailable';
          categoryStatusTone = 'text-[#F59E0B]';
        } else if (summary.status === 'not-scanned') {
          categoryStatusLabel = 'Not scanned';
          categoryStatusTone = 'text-[#8B95A5]';
        } else if (summary.status === 'partial') {
          categoryStatusLabel = `${summary.scannedCount} of ${summary.totalModules} scanned (${summary.notScannedCount > 0 ? `${summary.notScannedCount} not scanned` : ''}${summary.notScannedCount > 0 && summary.unavailableCount > 0 ? ', ' : ''}${summary.unavailableCount > 0 ? `${summary.unavailableCount} unavailable` : ''})`;
          categoryStatusTone =
            summary.unavailableCount > 0 ? 'text-[#F59E0B]' : 'text-[#94A3B8]';
        }

        return (
          <section key={catId} aria-label={meta.title}>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2 px-1">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: meta.accentColor }}
                />
                <h2 className="font-display text-sm font-semibold tracking-tight text-white">
                  {meta.title}
                </h2>
              </div>
              <span className={`font-mono text-xs font-medium ${categoryStatusTone}`}>
                {categoryStatusLabel}
              </span>
            </div>

            <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#161920] divide-y divide-white/[0.06]">
              {catModules.map((mod) => {
                const unresolved = mod.findings.filter((f) => !f.resolved);
                const resolvedCount = mod.findings.filter((f) => f.resolved).length;
                const isExpandable =
                  mod.findings.length > 0 || Boolean(mod.statusNote);

                // Fix: single-click collapse works properly even when auto-expanded
                const isExpanded =
                  expandedModules[mod.id] !== undefined
                    ? expandedModules[mod.id]
                    : unresolved.length > 0;

                const iconTone =
                  mod.checkStatus === 'not-scanned'
                    ? 'text-[#64748B]'
                    : mod.checkStatus === 'unavailable'
                      ? 'text-[#F59E0B]'
                      : unresolved.length > 0
                        ? 'text-[#FBBF24]'
                        : mod.checkStatus === 'scanned'
                          ? 'text-[#34D399]'
                          : 'text-[#8B95A5]';

                return (
                  <div key={mod.id} className="transition-colors">
                    <button
                      type="button"
                      disabled={!isExpandable}
                      onClick={() => {
                        if (isExpandable) toggleExpanded(mod.id, isExpanded);
                      }}
                      aria-expanded={isExpandable ? isExpanded : undefined}
                      className={`flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors ${
                        isExpandable
                          ? 'cursor-pointer hover:bg-white/[0.025]'
                          : 'cursor-default'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-3.5">
                        {renderModuleIcon(mod.iconKey, iconTone)}
                        <div className="min-w-0">
                          <div className="font-display text-[13.5px] font-medium text-white truncate">
                            {mod.title}
                          </div>
                          <div className="mt-0.5 text-xs text-[#7E8899] truncate">
                            {mod.statusNote || mod.description}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-3">
                        {/* Fix 4 & 7: Truthful per-module status indicators */}
                        {mod.checkStatus === 'not-scanned' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#788395]">
                            <MinusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            Not scanned
                          </span>
                        ) : mod.checkStatus === 'unavailable' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#F59E0B]">
                            <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            Unavailable
                          </span>
                        ) : scanPhase === 'scanning' ? (
                          <span className="font-mono text-xs text-[#7DD3FC]">
                            Scanning...
                          </span>
                        ) : mod.checkStatus === 'idle' ? (
                          <span className="text-xs text-[#64748B]">Ready</span>
                        ) : unresolved.length > 0 ? (
                          <span className="font-mono text-xs font-semibold text-[#FBBF24] tabular-nums">
                            {unresolved.length}{' '}
                            {unresolved.length === 1 ? 'finding' : 'findings'}
                          </span>
                        ) : resolvedCount > 0 ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#34D399]">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Resolved ({resolvedCount})
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#34D399]">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Passed
                          </span>
                        )}

                        {isExpandable && (
                          <ChevronDown
                            className={`h-4 w-4 text-[#788395] transition-transform duration-150 ${
                              isExpanded ? 'rotate-180' : ''
                            }`}
                            aria-hidden="true"
                          />
                        )}
                      </div>
                    </button>

                    {isExpandable && isExpanded && (
                      <div className="border-t border-white/[0.06] bg-[#11141B] px-5 py-3.5 space-y-2.5">
                        {mod.statusNote && mod.findings.length === 0 && (
                          <div className="rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-3.5 py-2.5 text-xs text-[#FCD34D]">
                            {mod.statusNote}
                          </div>
                        )}

                        {mod.findings.map((finding) => (
                          <div
                            key={finding.id}
                            className={`flex flex-col gap-2.5 rounded-lg border px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between ${
                              finding.resolved
                                ? 'border-[#34D399]/20 bg-[#34D399]/[0.04]'
                                : 'border-white/[0.07] bg-[#161A23]'
                            }`}
                          >
                            <label className="flex min-w-0 cursor-pointer items-start gap-3">
                              <input
                                type="checkbox"
                                checked={finding.selected}
                                disabled={finding.resolved || scanPhase === 'fixing'}
                                onChange={() => onToggleFinding(mod.id, finding.id)}
                                className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-white/25 accent-[#2563EB] disabled:cursor-not-allowed"
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`text-xs font-semibold ${
                                      finding.resolved
                                        ? 'text-[#94A3B8] line-through'
                                        : 'text-white'
                                    }`}
                                  >
                                    {finding.label}
                                  </span>
                                  <span className="font-mono text-[11px] text-[#7DD3FC]">
                                    {finding.impactLabel}
                                  </span>
                                </div>
                                <div className="mt-0.5 text-xs text-[#94A3B8]">
                                  {finding.detail}
                                </div>
                                {finding.partialSummary && !finding.resolved && (
                                  <div className="mt-1 font-mono text-[11px] text-[#F59E0B]">
                                    Partially cleaned ({finding.partialSummary.removed.toLocaleString()} removed · {finding.partialSummary.skipped.toLocaleString()} locked/skipped)
                                  </div>
                                )}
                                {finding.truncated && !finding.resolved && (
                                  <div className="mt-1 font-mono text-[11px] text-[#F59E0B]">
                                    Shortcut results are capped — run another scan after cleaning to confirm every shortcut is resolved.
                                  </div>
                                )}
                                <div className="mt-1 font-mono text-[11px] text-[#64748B] truncate">
                                  {finding.location}
                                </div>
                              </div>
                            </label>

                            {finding.resolved ? (
                              <span className="shrink-0 inline-flex items-center gap-1 text-xs font-medium text-[#34D399]">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Cleaned
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={scanPhase === 'fixing'}
                                onClick={() => onFixSingleModule([finding.id])}
                                className="shrink-0 cursor-pointer self-start sm:self-center rounded-md border border-[#7DD3FC]/35 bg-[#7DD3FC]/10 px-3 py-1.5 text-xs font-semibold text-[#7DD3FC] whitespace-nowrap transition-colors hover:bg-[#7DD3FC]/20 disabled:opacity-45"
                              >
                                Clean Item
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
