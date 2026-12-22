import {
  DEFAULT_CUSTOM_LEVERS_MAP,
  INITIAL_HISTORY,
  INITIAL_MODULES,
  INITIAL_SCHEDULE,
  PERFORMANCE_PROFILES,
  SAMPLE_BATTERY_REPORT,
  SAMPLE_DISK_CATEGORIES,
  SAMPLE_LARGE_FILES,
  SAMPLE_PREVIEW_FINDINGS,
  SAMPLE_PROCESSES,
  SAMPLE_PROFILE_SYSTEM_STATE,
  SAMPLE_STARTUP_APPS,
  SAMPLE_TELEMETRY,
  UNSCANNED_MODULE_IDS,
} from '../data/diagnosticsData';
import {
  CategoryId,
  DiagnosticModule,
  ModuleCheckStatus,
  OptimizationLevers,
  PerformanceProfileId,
  ProfileSystemState,
  TrayPreferences,
} from '../types/performance';

export const STORAGE_KEYS = {
  history: 'corepulse_history_v4',
  undo: 'corepulse_undo_v4',
  customLevers: 'corepulse_profile_levers_v1',
  sampleBaseline: 'corepulse_sample_baseline_v1',
  trayPrefs: 'corepulse_tray_prefs_v1',
};

export function mergeCustomLevers(
  candidate: Partial<Record<PerformanceProfileId, OptimizationLevers>> | null | undefined
): Record<PerformanceProfileId, OptimizationLevers> {
  const merged = {} as Record<PerformanceProfileId, OptimizationLevers>;
  for (const profile of PERFORMANCE_PROFILES) {
    const custom = candidate?.[profile.id];
    const def = profile.defaultLevers;
    merged[profile.id] = {
      powerPlan: {
        enabled: custom?.powerPlan?.enabled ?? def.powerPlan.enabled,
        target: custom?.powerPlan?.target ?? def.powerPlan.target,
      },
      displaySleep: {
        enabled: custom?.displaySleep?.enabled ?? def.displaySleep.enabled,
        monitorAcMin: custom?.displaySleep?.monitorAcMin ?? def.displaySleep.monitorAcMin,
        standbyAcMin: custom?.displaySleep?.standbyAcMin ?? def.displaySleep.standbyAcMin,
        monitorDcMin: custom?.displaySleep?.monitorDcMin ?? def.displaySleep.monitorDcMin,
        standbyDcMin: custom?.displaySleep?.standbyDcMin ?? def.displaySleep.standbyDcMin,
      },
      gameMode: {
        enabled: custom?.gameMode?.enabled ?? def.gameMode.enabled,
        value: custom?.gameMode?.value ?? def.gameMode.value,
      },
      transparency: {
        enabled: custom?.transparency?.enabled ?? def.transparency.enabled,
        value: custom?.transparency?.value ?? def.transparency.value,
      },
      flushDns: {
        enabled: custom?.flushDns?.enabled ?? def.flushDns.enabled,
      },
    };
  }
  return merged;
}

export function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function formatTime12(time24: string): string {
  const [hStr, mStr] = time24.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return time24;
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

export function formatStorageMB(mb: number): string {
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  return `${Math.round(mb)} MB`;
}

export function nowStamp(): string {
  return new Date().toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function getDesktopBridge() {
  return typeof window !== 'undefined' ? window.corepulseDesktop : undefined;
}

export interface CategorySummary {
  status: 'idle' | 'attention' | 'all-clear' | 'partial' | 'not-scanned' | 'unavailable';
  unresolvedFindings: number;
  scannedCount: number;
  notScannedCount: number;
  unavailableCount: number;
  totalModules: number;
  isAllClear: boolean;
}

export {
  DEFAULT_CUSTOM_LEVERS_MAP,
  INITIAL_HISTORY,
  INITIAL_MODULES,
  INITIAL_SCHEDULE,
  PERFORMANCE_PROFILES,
  SAMPLE_BATTERY_REPORT,
  SAMPLE_DISK_CATEGORIES,
  SAMPLE_LARGE_FILES,
  SAMPLE_PREVIEW_FINDINGS,
  SAMPLE_PROCESSES,
  SAMPLE_PROFILE_SYSTEM_STATE,
  SAMPLE_STARTUP_APPS,
  SAMPLE_TELEMETRY,
  UNSCANNED_MODULE_IDS,
};
export type { CategoryId, DiagnosticModule, ModuleCheckStatus, TrayPreferences };
