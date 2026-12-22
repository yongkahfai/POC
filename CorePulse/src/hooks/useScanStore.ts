import { useCallback, useMemo, useState } from 'react';
import {
  DEFAULT_CUSTOM_LEVERS_MAP,
  DiagnosticModule,
  INITIAL_HISTORY,
  INITIAL_MODULES,
  ModuleCheckStatus,
  STORAGE_KEYS,
  UNSCANNED_MODULE_IDS,
  CategorySummary,
  loadJson,
} from './storeUtils';
import {
  CategoryId,
  DiagnosticFinding,
  ScanPhase,
  ScanHistoryEntry,
} from '../types/performance';

export function useScanStore() {
  const [scanPhase, setScanPhase] = useState<ScanPhase>('idle');
  const [scanProgress, setScanProgress] = useState(0);
  const [currentScanLabel, setCurrentScanLabel] = useState('');
  const [filesScanned, setFilesScanned] = useState(0);

  const [modules, setModules] = useState<DiagnosticModule[]>(() =>
    INITIAL_MODULES.map((m) => ({ ...m, findings: [] }))
  );

  const [history, setHistory] = useState<ScanHistoryEntry[]>(() =>
    loadJson<ScanHistoryEntry[]>(STORAGE_KEYS.history, INITIAL_HISTORY)
  );

  // Derived statistics & honest per-category summaries (Fix 4 & 7)
  const stats = useMemo(() => {
    let totalUnresolved = 0;
    let totalSelected = 0;
    let reclaimableMB = 0;

    const categoryGroups: Record<CategoryId, DiagnosticModule[]> = {
      performance: [],
      internet: [],
      protection: [],
    };

    for (const mod of modules) {
      categoryGroups[mod.category].push(mod);
      for (const f of mod.findings) {
        if (!f.resolved) {
          totalUnresolved += 1;
          if (f.selected) {
            totalSelected += 1;
            reclaimableMB += f.sizeMB ?? 0;
          }
        }
      }
    }

    const byCategory: Record<CategoryId, number> = {
      performance: 0,
      internet: 0,
      protection: 0,
    };
    const byCategorySummary = {} as Record<CategoryId, CategorySummary>;

    for (const cat of ['performance', 'internet', 'protection'] as CategoryId[]) {
      const list = categoryGroups[cat];
      let unresolvedFindings = 0;
      let scannedCount = 0;
      let notScannedCount = 0;
      let unavailableCount = 0;

      for (const mod of list) {
        if (mod.checkStatus === 'scanned') scannedCount += 1;
        else if (mod.checkStatus === 'unavailable') unavailableCount += 1;
        else if (mod.checkStatus === 'not-scanned') notScannedCount += 1;
        unresolvedFindings += mod.findings.filter((f) => !f.resolved).length;
      }

      byCategory[cat] = unresolvedFindings;

      let status: CategorySummary['status'] = 'idle';
      if (scanPhase === 'idle' || scanPhase === 'scanning') {
        status = 'idle';
      } else if (unresolvedFindings > 0) {
        status = 'attention';
      } else if (
        list.length > 0 &&
        scannedCount === list.length &&
        notScannedCount === 0 &&
        unavailableCount === 0
      ) {
        status = 'all-clear';
      } else if (unavailableCount > 0 && scannedCount === 0) {
        status = 'unavailable';
      } else if (notScannedCount === list.length) {
        status = 'not-scanned';
      } else {
        status = 'partial';
      }

      byCategorySummary[cat] = {
        status,
        unresolvedFindings,
        scannedCount,
        notScannedCount,
        unavailableCount,
        totalModules: list.length,
        isAllClear: status === 'all-clear',
      };
    }

    const scannedCount = modules.filter((m) => m.checkStatus === 'scanned').length;
    const unavailableCount = modules.filter((m) => m.checkStatus === 'unavailable').length;
    const notScannedCount = modules.filter((m) => m.checkStatus === 'not-scanned').length;

    return {
      totalUnresolved,
      totalSelected,
      reclaimableMB: Number(reclaimableMB.toFixed(1)),
      byCategory,
      byCategorySummary,
      scannedCount,
      unavailableCount,
      notScannedCount,
    };
  }, [modules, scanPhase]);

  const toggleFinding = useCallback((moduleId: string, findingId: string) => {
    setModules((prev) =>
      prev.map((mod) =>
        mod.id !== moduleId
          ? mod
          : {
              ...mod,
              findings: mod.findings.map((f) =>
                f.id === findingId && !f.resolved ? { ...f, selected: !f.selected } : f
              ),
            }
      )
    );
  }, []);

  return {
    scanPhase,
    setScanPhase,
    scanProgress,
    setScanProgress,
    currentScanLabel,
    setCurrentScanLabel,
    filesScanned,
    setFilesScanned,
    modules,
    setModules,
    history,
    setHistory,
    stats,
    toggleFinding,
  };
}
