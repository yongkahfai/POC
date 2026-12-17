import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  FileCheck2,
  Gauge,
  Globe,
  LayoutGrid,
  Laptop,
  Lock,
  MousePointerClick,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Wifi,
  Wrench,
} from 'lucide-react';
import { CATEGORY_META } from '../data/diagnosticsData';
import {
  CategoryId,
  DiagnosticModule,
  IssueSeverity,
  ScanPhase,
} from '../types/performance';

interface ResultsOverviewTabProps {
  scanPhase: ScanPhase;
  modules: DiagnosticModule[];
  scannedModulesCount: number;
  byCategoryCounts: Record<CategoryId, number>;
  onToggleFinding: (moduleId: string, findingId: string) => void;
  onFixSingleModule: (findingIds: string[]) => void;
}

const CATEGORY_ORDER: CategoryId[] = ['tuneup', 'internet', 'security'];

function renderCategoryIcon(id: CategoryId) {
  switch (id) {
    case 'tuneup':
      return <Laptop className="h-5 w-5" aria-hidden="true" />;
    case 'internet':
      return <Wifi className="h-5 w-5" aria-hidden="true" />;
    case 'security':
      return <ShieldAlert className="h-5 w-5" aria-hidden="true" />;
  }
}

function renderModuleIcon(iconName: DiagnosticModule['iconName']) {
  const cls = 'h-[18px] w-[18px] text-[#CBD5E1] shrink-0';
  switch (iconName) {
    case 'trash':
      return <Trash2 className={cls} aria-hidden="true" />;
    case 'pointer':
      return <MousePointerClick className={cls} aria-hidden="true" />;
    case 'grid':
      return <LayoutGrid className={cls} aria-hidden="true" />;
    case 'alert':
      return <AlertTriangle className={cls} aria-hidden="true" />;
    case 'sliders':
      return <SlidersHorizontal className={cls} aria-hidden="true" />;
    case 'globe':
      return <Globe className={cls} aria-hidden="true" />;
    case 'gauge':
      return <Gauge className={cls} aria-hidden="true" />;
    case 'wifi':
      return <Wifi className={cls} aria-hidden="true" />;
    case 'activity':
      return <Activity className={cls} aria-hidden="true" />;
    case 'shield':
      return <Shield className={cls} aria-hidden="true" />;
    case 'bug':
      return <Bug className={cls} aria-hidden="true" />;
    case 'lock':
      return <Lock className={cls} aria-hidden="true" />;
    case 'fileCheck':
      return <FileCheck2 className={cls} aria-hidden="true" />;
  }
}

function severityTextClass(severity: IssueSeverity): string {
  switch (severity) {
    case 'high':
      return 'text-[#F87171]';
    case 'medium':
      return 'text-[#FBBF24]';
    case 'low':
      return 'text-[#9CC7FF]';
  }
}

function severityLabel(severity: IssueSeverity): string {
  switch (severity) {
    case 'high':
      return 'High priority';
    case 'medium':
      return 'Recommended';
    case 'low':
      return 'Minor';
  }
}

export function ResultsOverviewTab({
  scanPhase,
  modules,
  scannedModulesCount,
  byCategoryCounts,
  onToggleFinding,
  onFixSingleModule,
}: ResultsOverviewTabProps) {
  const [selectedCategory, setSelectedCategory] = useState<CategoryId>('tuneup');
  const [expandedModuleId, setExpandedModuleId] = useState<string | null>(null);

  const activeMeta = CATEGORY_META[selectedCategory];
  const visibleModules = modules.filter((m) => m.categoryId === selectedCategory);
  const showResultsMode =
    scanPhase === 'results' || scanPhase === 'fixing' || scanPhase === 'healthy';

  return (
    <div className="rounded-b-xl rounded-tr-xl border border-white/[0.08] bg-[#1E1F23] p-6">
      {/* Section Header */}
      <div>
        <h2 className="font-display text-lg font-semibold text-white">
          {showResultsMode
            ? 'Diagnostic results by category'
            : 'Learn more about CorePulse Smart Performance'}
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[#A1A8B3]">
          {showResultsMode
            ? 'Select a category below to inspect individual findings, adjust selections, or apply targeted fixes.'
            : 'Our software can proactively scan your PC 24x7 to find and fix issues as they arise, so that your PC always has top-notch performance.'}
        </p>
      </div>

      {/* Three category selector tiles matching reference screenshot */}
      <div
        role="tablist"
        aria-label="Diagnostic categories"
        className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-3"
      >
        {CATEGORY_ORDER.map((catId) => {
          const meta = CATEGORY_META[catId];
          const isSelected = selectedCategory === catId;
          const issueCount = byCategoryCounts[catId];

          return (
            <button
              key={catId}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => {
                setSelectedCategory(catId);
                setExpandedModuleId(null);
              }}
              className={`cursor-pointer flex flex-col items-center justify-center rounded-lg border px-4 py-4 text-center transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9CC7FF] ${
                isSelected
                  ? 'border-[#4F83F5] bg-[#1E4FBD] text-white'
                  : 'border-white/25 bg-[#191A1E] text-[#E5E7EB] hover:border-white/45 hover:bg-[#23252C]'
              }`}
            >
              {renderCategoryIcon(catId)}
              <span className="mt-2 font-display text-sm font-semibold whitespace-nowrap">
                {meta.title}
              </span>
              {showResultsMode && (
                <span
                  className={`mt-1 text-xs font-mono tabular-nums ${
                    isSelected
                      ? 'text-[#DBEAFE]'
                      : issueCount > 0
                        ? 'text-[#FBBF24]'
                        : 'text-[#4ADE80]'
                  }`}
                >
                  {issueCount > 0
                    ? `${issueCount} ${issueCount === 1 ? 'issue' : 'issues'}`
                    : 'All clear'}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Category explanatory copy */}
      <div className="mt-6">
        <h3 className="font-display text-base font-semibold text-white">
          {activeMeta.headline}
        </h3>
        <p className="mt-1.5 text-sm leading-relaxed text-[#A1A8B3]">
          {activeMeta.description}
        </p>
      </div>

      {/* Diagnostic Modules List */}
      <div className="mt-5 overflow-hidden rounded-lg border border-white/20 divide-y divide-white/15 bg-[#1B1C20]">
        {visibleModules.map((mod) => {
          const globalIndex = modules.findIndex((m) => m.id === mod.id);
          const unresolvedFindings = mod.findings.filter((f) => !f.resolved);
          const totalFindings = mod.findings.length;
          const isExpanded =
            expandedModuleId === mod.id ||
            (showResultsMode && unresolvedFindings.length > 0 && expandedModuleId === null && mod.id === visibleModules.find((m) => m.findings.some((f) => !f.resolved))?.id);

          const isCheckedInScan =
            scanPhase === 'scanning' && globalIndex < scannedModulesCount;
          const isCurrentlyScanning =
            scanPhase === 'scanning' && globalIndex === scannedModulesCount;

          return (
            <div key={mod.id} className="transition-colors duration-150">
              <button
                type="button"
                onClick={() =>
                  setExpandedModuleId((prev) => (prev === mod.id ? null : mod.id))
                }
                aria-expanded={isExpanded}
                className="cursor-pointer flex w-full items-center justify-between gap-4 px-5 py-4 text-left hover:bg-white/[0.03] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#9CC7FF]"
              >
                <div className="flex items-start gap-4 min-w-0">
                  <div className="mt-0.5">{renderModuleIcon(mod.iconName)}</div>
                  <div className="min-w-0">
                    <div className="font-display text-sm font-semibold text-white">
                      {mod.title}
                    </div>
                    <p className="mt-0.5 text-xs text-[#A1A8B3] leading-relaxed">
                      {mod.subtitle}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {scanPhase === 'scanning' && (
                    <span className="text-xs font-mono tabular-nums text-[#A1A8B3]">
                      {isCheckedInScan ? (
                        <span className="text-[#4ADE80]">Checked</span>
                      ) : isCurrentlyScanning ? (
                        <span className="text-[#9CC7FF]">Scanning...</span>
                      ) : (
                        'Queued'
                      )}
                    </span>
                  )}

                  {showResultsMode && (
                    <span
                      className={`text-xs font-mono tabular-nums ${
                        unresolvedFindings.length > 0
                          ? 'text-[#FBBF24]'
                          : 'text-[#4ADE80]'
                      }`}
                    >
                      {unresolvedFindings.length > 0
                        ? `${unresolvedFindings.length} found`
                        : totalFindings > 0
                          ? 'Resolved'
                          : 'Healthy'}
                    </span>
                  )}

                  <ChevronDown
                    className={`h-4 w-4 text-[#8B93A1] transition-transform duration-150 ${
                      isExpanded ? 'rotate-180 text-white' : ''
                    }`}
                    aria-hidden="true"
                  />
                </div>
              </button>

              {/* Expanded detail area */}
              {isExpanded && (
                <div className="border-t border-white/[0.07] bg-[#16171B] px-5 py-4">
                  {!showResultsMode ? (
                    <p className="text-xs leading-relaxed text-[#B4BCC8]">
                      {mod.explanation}
                    </p>
                  ) : mod.findings.length === 0 ? (
                    <div className="flex items-center gap-2 text-xs text-[#4ADE80]">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>
                        No issues detected in {mod.title}. All system checks passed.
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {mod.findings.map((finding) => (
                        <div
                          key={finding.id}
                          className="flex flex-col gap-2 rounded-md border border-white/[0.08] bg-[#1E1F23] px-3.5 py-3 sm:flex-row sm:items-start sm:justify-between"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            {finding.resolved ? (
                              <span
                                className="mt-0.5 flex h-4 w-4 items-center justify-center rounded bg-[#22C55E]/20 text-[#4ADE80] shrink-0"
                                aria-label="Resolved"
                              >
                                <Check className="h-3 w-3" />
                              </span>
                            ) : (
                              <input
                                type="checkbox"
                                checked={finding.selected}
                                disabled={scanPhase === 'fixing'}
                                onChange={() => onToggleFinding(mod.id, finding.id)}
                                aria-label={`Select ${finding.label}`}
                                className="mt-1 h-4 w-4 cursor-pointer rounded border-white/30 bg-[#141416] accent-[#3B82F6] shrink-0"
                              />
                            )}
                            <div className="min-w-0">
                              <div
                                className={`text-sm font-medium ${
                                  finding.resolved
                                    ? 'text-[#8B93A1] line-through'
                                    : 'text-white'
                                }`}
                              >
                                {finding.label}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-[#8B93A1] truncate">
                                {finding.location}
                              </div>
                              <p className="mt-1 text-xs text-[#A1A8B3]">
                                {finding.detail}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 pl-7 text-xs sm:flex-col sm:items-end sm:pl-0 shrink-0 tabular-nums">
                            <span className="font-mono text-[#E5E7EB]">
                              {finding.impactLabel}
                            </span>
                            <span
                              className={
                                finding.resolved
                                  ? 'text-[#4ADE80]'
                                  : severityTextClass(finding.severity)
                              }
                            >
                              {finding.resolved
                                ? 'Fixed'
                                : severityLabel(finding.severity)}
                            </span>
                          </div>
                        </div>
                      ))}

                      {unresolvedFindings.length > 0 && scanPhase !== 'fixing' && (
                        <div className="flex justify-end pt-1">
                          <button
                            type="button"
                            onClick={() =>
                              onFixSingleModule(unresolvedFindings.map((f) => f.id))
                            }
                            className="cursor-pointer inline-flex items-center gap-1.5 rounded-md border border-[#9CC7FF]/35 bg-[#9CC7FF]/10 px-3 py-1.5 text-xs font-semibold text-[#9CC7FF] whitespace-nowrap transition-colors duration-150 hover:bg-[#9CC7FF]/20"
                          >
                            <Wrench className="h-3.5 w-3.5" />
                            Fix {mod.title} ({unresolvedFindings.length})
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
