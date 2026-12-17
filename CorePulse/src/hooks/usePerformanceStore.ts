import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  ActiveProcess,
  BatteryHealthReport,
  CategoryId,
  DiagnosticModule,
  DiskCategory,
  LargeFileItem,
  ModuleCheckStatus,
  OptimizationLevers,
  PendingConfirmation,
  PerformanceProfileId,
  PrivilegeStatus,
  ProfileExecutionReport,
  ProfileLeverStepResult,
  ProfileSystemState,
  ProofMetrics,
  ScanHistoryEntry,
  ScanPhase,
  ScanSchedule,
  ScheduledScanHistoryEntry,
  StartupApp,
  TelemetryPoint,
  ToastNotice,
  TrayPreferences,
  UndoLogEntry,
  WorkspaceSection,
} from '../types/performance';

const STORAGE_KEYS = {
  history: 'corepulse_history_v4',
  undo: 'corepulse_undo_v4',
  customLevers: 'corepulse_profile_levers_v1',
  sampleBaseline: 'corepulse_sample_baseline_v1',
  trayPrefs: 'corepulse_tray_prefs_v1',
};

function mergeCustomLevers(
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

function loadJson<T>(key: string, fallback: T): T {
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

function nowStamp(): string {
  return new Date().toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getDesktopBridge() {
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

export function usePerformanceStore() {
  const isDesktop = Boolean(getDesktopBridge()?.isDesktop);

  const [activeSection, setActiveSection] = useState<WorkspaceSection>('overview');
  const [scanPhase, setScanPhase] = useState<ScanPhase>('idle');
  const [scanProgress, setScanProgress] = useState(0);
  const [currentScanLabel, setCurrentScanLabel] = useState('');
  const [filesScanned, setFilesScanned] = useState(0);
  const [fixProgress, setFixProgress] = useState(0);
  const [currentFixLabel, setCurrentFixLabel] = useState('');

  const [modules, setModules] = useState<DiagnosticModule[]>(() =>
    INITIAL_MODULES.map((m) => ({ ...m, findings: [] }))
  );

  // Fix 3: Start disabled; hydrate real Windows Task Scheduler state on desktop mount
  const [schedule, setSchedule] = useState<ScanSchedule>(INITIAL_SCHEDULE);
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [scheduledHistory, setScheduledHistory] = useState<ScheduledScanHistoryEntry[]>([]);

  const [startupApps, setStartupApps] = useState<StartupApp[]>(() =>
    isDesktop ? [] : SAMPLE_STARTUP_APPS
  );
  const [diskCategories, setDiskCategories] = useState<DiskCategory[]>(() =>
    isDesktop ? [] : SAMPLE_DISK_CATEGORIES
  );
  const [diskTotalGB, setDiskTotalGB] = useState<number>(isDesktop ? 0 : 512);
  const [diskUsedGB, setDiskUsedGB] = useState<number>(isDesktop ? 0 : 250);
  const [diskFreeGB, setDiskFreeGB] = useState<number>(isDesktop ? 0 : 262);

  // Fix 2: Empty telemetry & processes on desktop until real IPC samples arrive
  const [telemetry, setTelemetry] = useState<TelemetryPoint[]>(() =>
    isDesktop ? [] : SAMPLE_TELEMETRY
  );
  const [processes, setProcesses] = useState<ActiveProcess[]>(() =>
    isDesktop ? [] : SAMPLE_PROCESSES
  );
  const [hardwareSpec, setHardwareSpec] = useState({
    cpuSummary: isDesktop ? 'Reading Windows processor...' : 'Sample Preview CPU (Browser Mode)',
    totalMemGB: isDesktop ? 0 : 16,
    hostname: isDesktop ? 'Windows PC' : 'Browser Sample Preview',
  });
  const [monitorPaused, setMonitorPaused] = useState(false);

  // Windows Administrator privilege state (Administrator vs Standard User vs Browser Preview)
  const [privilegeStatus, setPrivilegeStatus] = useState<PrivilegeStatus>(() =>
    isDesktop ? 'standard' : 'preview'
  );
  const [relaunchBusy, setRelaunchBusy] = useState(false);

  // Activity Optimization Profiles, Windows Baseline Snapshot, and System Tray Preferences
  const [activeProfile, setActiveProfile] = useState<PerformanceProfileId | null>(() =>
    isDesktop ? null : 'work'
  );
  const [activeProfileLabel, setActiveProfileLabel] = useState<string | null>(() =>
    isDesktop ? null : 'Balanced (Sample Preview)'
  );
  const [profileApplying, setProfileApplying] = useState<PerformanceProfileId | null>(null);
  const [profileBaselineRestoring, setProfileBaselineRestoring] = useState(false);
  const [profileStateRefreshing, setProfileStateRefreshing] = useState(false);
  const [profileSystemState, setProfileSystemState] = useState<ProfileSystemState | null>(() =>
    isDesktop ? null : SAMPLE_PROFILE_SYSTEM_STATE
  );
  const [profileBaseline, setProfileBaseline] = useState<ProfileSystemState | null>(() =>
    isDesktop ? null : loadJson<ProfileSystemState | null>(STORAGE_KEYS.sampleBaseline, null)
  );
  const [customProfileLevers, setCustomProfileLevers] = useState<
    Record<PerformanceProfileId, OptimizationLevers>
  >(() =>
    mergeCustomLevers(
      loadJson<Partial<Record<PerformanceProfileId, OptimizationLevers>>>(
        STORAGE_KEYS.customLevers,
        DEFAULT_CUSTOM_LEVERS_MAP
      )
    )
  );
  const [lastProfileReport, setLastProfileReport] = useState<ProfileExecutionReport | null>(null);
  const [trayPrefs, setTrayPrefs] = useState<TrayPreferences>(() =>
    loadJson<TrayPreferences>(STORAGE_KEYS.trayPrefs, { minimizeToTrayOnClose: true })
  );

  // Differentiator 2: Battery Health
  const [batteryReport, setBatteryReport] = useState<BatteryHealthReport>(() =>
    isDesktop
      ? {
          present: false,
          healthPercent: null,
          wearPercent: null,
          designCapacityMWh: null,
          fullChargeCapacityMWh: null,
          cycleCount: null,
          chargePercent: null,
        }
      : SAMPLE_BATTERY_REPORT
  );
  const [batteryLoading, setBatteryLoading] = useState(false);

  // Differentiator 3: Large File Hunter
  const [largeFiles, setLargeFiles] = useState<LargeFileItem[]>(() =>
    isDesktop ? [] : SAMPLE_LARGE_FILES
  );
  const [largeFilesScanning, setLargeFilesScanning] = useState(false);

  // Differentiator 4: Safe Undo Log & Honest Before/After Proof
  const [undoLog, setUndoLog] = useState<UndoLogEntry[]>(() =>
    loadJson<UndoLogEntry[]>(STORAGE_KEYS.undo, [])
  );
  const [proofMetrics, setProofMetrics] = useState<ProofMetrics>({
    beforeIssues: null,
    afterIssues: null,
    reclaimedMB: 0,
    filesRemoved: 0,
    startupDisabledCount: 0,
    startupSavedSec: null,
  });

  const [history, setHistory] = useState<ScanHistoryEntry[]>(() =>
    loadJson<ScanHistoryEntry[]>(STORAGE_KEYS.history, INITIAL_HISTORY)
  );
  const [lastResolvedSummary, setLastResolvedSummary] = useState<{
    fixedCount: number;
    skippedCount: number;
    reclaimedMB: number;
  }>({ fixedCount: 0, skippedCount: 0, reclaimedMB: 0 });

  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  // Fix 10: Operation tokens & last completed desktop scanId
  const scanTimerRef = useRef<number | null>(null);
  const scanStartRef = useRef<number>(0);
  const scanTokenRef = useRef<number>(0);
  const lastCompletedScanIdRef = useRef<number | null>(null);
  const telemetryInFlightRef = useRef<boolean>(false);
  const lastSampleSeqRef = useRef<number>(0);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history));
    } catch {
      // Ignore storage quota errors
    }
  }, [history]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.undo, JSON.stringify(undoLog));
    } catch {
      // Ignore storage quota errors
    }
  }, [undoLog]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.customLevers, JSON.stringify(customProfileLevers));
    } catch {
      // Ignore storage quota errors
    }
  }, [customProfileLevers]);

  useEffect(() => {
    if (isDesktop) return;
    try {
      if (profileBaseline) {
        localStorage.setItem(STORAGE_KEYS.sampleBaseline, JSON.stringify(profileBaseline));
      } else {
        localStorage.removeItem(STORAGE_KEYS.sampleBaseline);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [isDesktop, profileBaseline]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.trayPrefs, JSON.stringify(trayPrefs));
    } catch {
      // Ignore storage quota errors
    }
  }, [trayPrefs]);

  const pushToast = useCallback(
    (message: string, tone: ToastNotice['tone'] = 'info') => {
      const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const recordUndoEntry = useCallback((entry: Omit<UndoLogEntry, 'id' | 'timestamp'>) => {
    setUndoLog((prev) => [
      {
        ...entry,
        id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowStamp(),
      },
      ...prev.slice(0, 29),
    ]);
  }, []);

  const clearTimers = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  // Fix 6 & 8: Build honest Drive C:\ breakdown (measured cleanable vs Other Used Space — NO synthetic OS/Apps split!)
  const hydrateDiskFromDesktop = useCallback(async () => {
    const desktop = getDesktopBridge();
    if (!desktop?.isDesktop) return;
    const disk = await desktop.getDiskInfo().catch(() => null);
    if (!disk) return;

    const tempCombined = Number((disk.userTempGB + disk.crashGB).toFixed(2));
    const cleanableTotal = Number((tempCombined + disk.browserGB + disk.recycleGB).toFixed(2));
    const otherUsed = Number(Math.max(0, disk.usedGB - cleanableTotal).toFixed(1));

    setDiskTotalGB(disk.totalGB);
    setDiskUsedGB(disk.usedGB);
    setDiskFreeGB(disk.freeGB);

    setDiskCategories([
      {
        id: 'disk-temp',
        name: 'Measured Cleanable Temp & Cache',
        sizeGB: cleanableTotal,
        color: '#F59E0B',
        description:
          'Enumerated files in %TEMP%, CrashDumps/Windows Temp, Chromium caches, and Recycle Bin.',
        folders: [
          {
            id: 'f-temp-win',
            name: 'User Temp & Crash Dumps',
            path: '%TEMP% & C:\\Windows\\Temp',
            sizeGB: tempCombined,
            cleanable: true,
            cleaned: tempCombined <= 0,
            capHit: Boolean(disk.tempCapHit),
          },
          {
            id: 'f-temp-shader',
            name: 'Browser Local Caches',
            path: 'Edge / Chrome / Brave Cache',
            sizeGB: disk.browserGB,
            cleanable: true,
            cleaned: disk.browserGB <= 0,
            capHit: Boolean(disk.browserCapHit),
          },
          {
            id: 'f-temp-recycle',
            name: 'Windows Recycle Bin',
            path: 'C:\\$Recycle.Bin',
            sizeGB: disk.recycleGB,
            cleanable: true,
            cleaned: disk.recycleGB <= 0,
          },
        ],
      },
      {
        id: 'disk-other',
        name: 'Other Used Space (Not Broken Down)',
        sizeGB: otherUsed,
        color: '#38BDF8',
        description:
          'Remaining Drive C:\\ space (Windows OS, installed programs, user files, and system data).',
        folders: [
          {
            id: 'f-other-used',
            name: 'All Other Drive C:\\ Data',
            path: 'C:\\ (Measured from Get-PSDrive)',
            sizeGB: otherUsed,
            cleanable: false,
          },
        ],
      },
    ]);
  }, []);

  const refreshBatteryHealth = useCallback(async () => {
    const desktop = getDesktopBridge();
    if (!desktop?.isDesktop) {
      setBatteryReport(SAMPLE_BATTERY_REPORT);
      return;
    }
    setBatteryLoading(true);
    try {
      const res = await desktop.getBatteryHealth();
      if (!res || !res.hasBattery) {
        setBatteryReport({
          present: false,
          healthPercent: null,
          wearPercent: null,
          designCapacityMWh: null,
          fullChargeCapacityMWh: null,
          cycleCount: null,
          chargePercent: null,
        });
      } else {
        const design = res.designCapacityMWh ?? null;
        const full = res.fullChargeCapacityMWh ?? null;
        const healthPct =
          design && full && design > 0
            ? Math.min(100, Math.max(1, Math.round((full / design) * 100)))
            : null;
        const wearPct =
          healthPct !== null ? Number(Math.max(0, 100 - healthPct).toFixed(1)) : null;

        setBatteryReport({
          present: true,
          deviceName: res.name || 'Internal Windows Battery',
          healthPercent: healthPct,
          wearPercent: wearPct,
          designCapacityMWh: design,
          fullChargeCapacityMWh: full,
          cycleCount: typeof res.cycleCount === 'number' ? res.cycleCount : null,
          chargePercent: typeof res.chargePercent === 'number' ? res.chargePercent : null,
          status: res.charging
            ? 'Charging (AC Connected)'
            : res.powerOnline
              ? 'Plugged In'
              : 'On Battery',
          estimatedRuntimeMin:
            res.estimatedRunTimeMin && res.estimatedRunTimeMin < 71582788
              ? res.estimatedRunTimeMin
              : null,
          dischargeRateMW: res.dischargeRateMW ?? null,
        });
      }
    } catch {
      // Keep previous report on error
    } finally {
      setBatteryLoading(false);
    }
  }, []);

  const refreshProfileSystemState = useCallback(async () => {
    const desktop = getDesktopBridge();
    if (!desktop?.isDesktop) {
      pushToast('Sample Preview state refreshed (run on Windows for live OS queries).', 'info');
      return;
    }
    setProfileStateRefreshing(true);
    try {
      const ws = await desktop.getProfileWorkspaceState();
      if (ws?.ok) {
        setProfileSystemState(ws.currentState);
        setActiveProfile(ws.activeProfileId);
        setActiveProfileLabel(ws.currentState?.powerSchemeName || null);
        setProfileBaseline(ws.baseline);
        if (ws.customLevers) {
          setCustomProfileLevers(mergeCustomLevers(ws.customLevers));
        }
        if (ws.trayPrefs) {
          setTrayPrefs(ws.trayPrefs);
        }
      }
    } catch {
      pushToast('Could not refresh live Windows profile state.', 'warning');
    } finally {
      setProfileStateRefreshing(false);
    }
  }, [pushToast]);

  // Hydrate real Windows data on Electron launch
  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop?.isDesktop) return;

    let cancelled = false;

    const hydrateAll = async () => {
      try {
        const [priv, realStartup, profileWs, schedRes, schedHist] = await Promise.all([
          desktop.getPrivilegeStatus().catch(() => null),
          desktop.getStartupApps().catch(() => null),
          desktop.getProfileWorkspaceState().catch(() => null),
          desktop.getSchedule().catch(() => null),
          desktop.getScheduledHistory().catch(() => []),
        ]);

        if (cancelled) return;

        if (priv) {
          setPrivilegeStatus(priv.isAdmin ? 'administrator' : 'standard');
        }

        if (Array.isArray(realStartup)) {
          setStartupApps(realStartup);
          const disabledCount = realStartup.filter((a) => !a.enabled).length;
          setProofMetrics((prev) => ({
            ...prev,
            startupDisabledCount: disabledCount,
            startupSavedSec: null,
          }));
        }

        if (profileWs?.ok) {
          setProfileSystemState(profileWs.currentState);
          setActiveProfile(profileWs.activeProfileId);
          setActiveProfileLabel(profileWs.currentState?.powerSchemeName || null);
          setProfileBaseline(profileWs.baseline);
          if (profileWs.customLevers) {
            setCustomProfileLevers(mergeCustomLevers(profileWs.customLevers));
          }
          if (profileWs.trayPrefs) {
            setTrayPrefs(profileWs.trayPrefs);
          }
        } else {
          setActiveProfile(null);
          setActiveProfileLabel(null);
        }

        if (schedRes?.exists && schedRes.schedule) {
          setSchedule(schedRes.schedule);
        } else {
          setSchedule((prev) => ({ ...prev, enabled: false }));
        }

        if (Array.isArray(schedHist)) {
          setScheduledHistory(schedHist);
        }

        await hydrateDiskFromDesktop();
        await refreshBatteryHealth();
      } catch {
        // Non-fatal hydration failure
      }
    };

    hydrateAll();
    return () => {
      cancelled = true;
    };
  }, [hydrateDiskFromDesktop, refreshBatteryHealth]);

  // Fix 2: Live telemetry loop with single-flight guard and monotonic sampleSeq
  useEffect(() => {
    if (monitorPaused) return;
    const desktop = getDesktopBridge();

    const sampleOnce = async () => {
      if (desktop?.isDesktop) {
        if (telemetryInFlightRef.current) return;
        telemetryInFlightRef.current = true;
        try {
          const sample = await desktop.getTelemetry();
          if (sample.sampleSeq <= lastSampleSeqRef.current) return;
          lastSampleSeqRef.current = sample.sampleSeq;

          const now = new Date();
          const label = `${String(now.getHours()).padStart(2, '0')}:${String(
            now.getMinutes()
          ).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;

          setHardwareSpec({
            cpuSummary: `${sample.cpuModel} (${sample.cpuCores} Logical Cores)`,
            totalMemGB: sample.totalMemGB,
            hostname: sample.hostname,
          });

          setTelemetry((prev) => [
            ...prev.slice(-19),
            {
              time: label,
              cpu: sample.cpu,
              memory: sample.memory,
              diskMBs: sample.diskMBs,
              networkMbps: sample.networkMbps,
            },
          ]);

          setProcesses(
            sample.topProcesses.map((p) => ({
              id: `pid-${p.Id}`,
              pid: p.Id,
              name: p.Name,
              category: p.protected ? 'Protected System' : 'Windows Process',
              cpuPercent: p.CpuPercent,
              memoryMB: p.MemMB,
              canEndTask: !p.protected,
            }))
          );
        } catch {
          // Ignore single polling hiccup
        } finally {
          telemetryInFlightRef.current = false;
        }
        return;
      }

      // Browser preview mode: gentle sample updates (clearly labeled Sample Preview)
      setTelemetry((prev) => {
        const last = prev[prev.length - 1] ?? SAMPLE_TELEMETRY[0];
        const now = new Date();
        const label = `${String(now.getHours()).padStart(2, '0')}:${String(
          now.getMinutes()
        ).padStart(2, '0')}`;
        const nextCpu = Math.max(
          8,
          Math.min(72, (last.cpu ?? 22) + Math.round((Math.random() - 0.48) * 6))
        );
        const nextMem = Math.max(
          42,
          Math.min(82, last.memory + Math.round((Math.random() - 0.5) * 2))
        );
        const nextDisk = Number(
          Math.max(1.2, Math.min(45, last.diskMBs + (Math.random() - 0.5) * 6)).toFixed(1)
        );
        const nextNet = Number(
          Math.max(0.5, Math.min(40, last.networkMbps + (Math.random() - 0.5) * 5)).toFixed(1)
        );
        return [
          ...prev.slice(-17),
          { time: label, cpu: nextCpu, memory: nextMem, diskMBs: nextDisk, networkMbps: nextNet },
        ];
      });
    };

    if (desktop?.isDesktop) {
      sampleOnce();
    }

    const id = window.setInterval(sampleOnce, desktop?.isDesktop ? 2500 : 3000);
    return () => window.clearInterval(id);
  }, [monitorPaused]);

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

    const byCategorySummary = {} as Record<CategoryId, CategorySummary>;
    const byCategory: Record<CategoryId, number> = {
      performance: 0,
      internet: 0,
      protection: 0,
    };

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

  const diskSummary = useMemo(() => {
    const cleanableGB = diskCategories
      .flatMap((c) => c.folders)
      .filter((f) => f.cleanable && !f.cleaned)
      .reduce((sum, f) => sum + f.sizeGB, 0);
    return {
      totalGB: diskTotalGB,
      usedGB: diskUsedGB,
      freeGB: diskFreeGB,
      cleanableGB: Number(cleanableGB.toFixed(2)),
    };
  }, [diskCategories, diskTotalGB, diskUsedGB, diskFreeGB]);

  // Fix 4 & 10: Honest diagnostic scan — no fake 240ms "Checked" timer; main process cancelable
  const startScan = useCallback(async () => {
    if (scanPhase === 'fixing') {
      pushToast('Wait for the current repair operation to finish before scanning.', 'warning');
      return;
    }

    clearTimers();
    const myToken = ++scanTokenRef.current;
    scanStartRef.current = Date.now();
    setActiveSection('overview');
    setScanPhase('scanning');
    setScanProgress(12);
    setFilesScanned(0);
    setCurrentScanLabel(
      isDesktop
        ? 'Scanning %TEMP%, caches, shortcuts, startup keys, and Windows security...'
        : 'Loading browser sample preview...'
    );

    // Reset statuses honestly while scan runs (never mark unscanned modules as checked)
    setModules(
      INITIAL_MODULES.map((m) => ({
        ...m,
        checkStatus: UNSCANNED_MODULE_IDS.has(m.id) ? 'not-scanned' : 'idle',
        statusNote: undefined,
        findings: [],
      }))
    );

    const desktop = getDesktopBridge();

    if (desktop?.isDesktop) {
      // Gentle indeterminate-feeling progress capped at 88% until real scan completes
      scanTimerRef.current = window.setInterval(() => {
        setScanProgress((prev) => (prev < 88 ? prev + 4 : prev));
      }, 450);

      try {
        const result = await desktop.scanSystem();
        clearTimers();

        if (scanTokenRef.current !== myToken || result.cancelled) {
          return;
        }

        if (!result.ok) {
          setScanPhase('idle');
          setScanProgress(0);
          setCurrentScanLabel('');
          pushToast(result.error || 'Windows diagnostic scan could not start.', 'warning');
          return;
        }

        lastCompletedScanIdRef.current = result.scanId ?? null;

        const findingsByModule = result.findingsByModule || {};
        const moduleStatuses = result.moduleStatuses || {};
        const moduleNotes = result.moduleNotes || {};

        const realModules: DiagnosticModule[] = INITIAL_MODULES.map((m) => {
          const status: ModuleCheckStatus =
            moduleStatuses[m.id] ??
            (UNSCANNED_MODULE_IDS.has(m.id) ? 'not-scanned' : 'scanned');
          return {
            ...m,
            checkStatus: status,
            statusNote: moduleNotes[m.id],
            findings: (findingsByModule[m.id] || []).map((f) => ({ ...f })),
          };
        });

        const foundCount = realModules.reduce((acc, m) => acc + m.findings.length, 0);
        const durationSec = Math.max(1, Math.round((Date.now() - scanStartRef.current) / 1000));

        setModules(realModules);
        setFilesScanned(result.filesInspected || 0);
        setScanProgress(100);
        setCurrentScanLabel('');
        setScanPhase(foundCount > 0 ? 'results' : 'healthy');

        setProofMetrics((prev) => ({
          ...prev,
          beforeIssues: foundCount,
          afterIssues: foundCount,
        }));

        setHistory((prev) => [
          {
            id: `h-${Date.now()}`,
            timestamp: nowStamp(),
            issuesFound: foundCount,
            issuesFixed: 0,
            spaceReclaimedMB: 0,
            durationSec,
            mode: 'Manual',
          },
          ...prev.slice(0, 14),
        ]);

        const unavailableTotal = realModules.filter(
          (m) => m.checkStatus === 'unavailable'
        ).length;

        pushToast(
          foundCount > 0
            ? `Scan finished on ${result.hostname || 'this PC'} — ${foundCount} finding${foundCount === 1 ? '' : 's'} detected.${unavailableTotal > 0 ? ` (${unavailableTotal} check unavailable)` : ''}`
            : unavailableTotal > 0
              ? `Scan finished on ${result.hostname || 'this PC'} — no issues in readable checks, but ${unavailableTotal} check${unavailableTotal === 1 ? '' : 's'} could not be read.`
              : `Scan finished on ${result.hostname || 'this PC'} — all ${realModules.length} checks passed.`,
          foundCount > 0 ? 'info' : unavailableTotal > 0 ? 'warning' : 'success'
        );
      } catch {
        clearTimers();
        if (scanTokenRef.current !== myToken) return;
        setScanPhase('idle');
        setScanProgress(0);
        pushToast('Windows diagnostic scan encountered an unexpected error.', 'warning');
      }
      return;
    }

    // Browser Sample Preview Mode
    window.setTimeout(() => {
      if (scanTokenRef.current !== myToken) return;
      const sampleModules: DiagnosticModule[] = INITIAL_MODULES.map((m) => ({
        ...m,
        checkStatus: UNSCANNED_MODULE_IDS.has(m.id) ? 'not-scanned' : 'scanned',
        findings: (SAMPLE_PREVIEW_FINDINGS[m.id] || []).map((f) => ({ ...f })),
      }));
      const foundCount = sampleModules.reduce((acc, m) => acc + m.findings.length, 0);

      setModules(sampleModules);
      setFilesScanned(1842);
      setScanProgress(100);
      setCurrentScanLabel('');
      setScanPhase('results');
      setProofMetrics((prev) => ({
        ...prev,
        beforeIssues: foundCount,
        afterIssues: foundCount,
      }));
      pushToast(
        'Sample Preview scan loaded. Download the Windows app to scan your actual PC.',
        'info'
      );
    }, 650);
  }, [clearTimers, isDesktop, pushToast, scanPhase]);

  // Fix 10: Real main-process cancellation
  const cancelScan = useCallback(async () => {
    scanTokenRef.current += 1;
    clearTimers();
    const desktop = getDesktopBridge();
    if (desktop?.isDesktop) {
      await desktop.cancelScan(null).catch(() => null);
    }
    setScanPhase('idle');
    setScanProgress(0);
    setCurrentScanLabel('');
    pushToast('Diagnostic scan cancelled.', 'info');
  }, [clearTimers, pushToast]);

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

  // Execute verified repair AFTER explicit user confirmation (Fix 6)
  const executeRepair = useCallback(
    async (targetIds: string[]) => {
      if (scanPhase === 'scanning' || scanPhase === 'fixing') {
        pushToast('Another operation is currently in progress.', 'warning');
        return;
      }

      const targets = modules.flatMap((m) =>
        m.findings
          .filter((f) => !f.resolved && targetIds.includes(f.id))
          .map((f) => ({ moduleId: m.id, finding: f }))
      );

      if (targets.length === 0) {
        pushToast('No eligible findings selected for repair.', 'warning');
        return;
      }

      clearTimers();
      setScanPhase('fixing');
      setFixProgress(20);
      // Fix 6: Honest progress copy — NO fabricated System Restore point message
      setCurrentFixLabel('Verifying disclosed cleanup targets...');

      const desktop = getDesktopBridge();

      if (desktop?.isDesktop) {
        setCurrentFixLabel(`Applying ${targets.length} verified repair action${targets.length === 1 ? '' : 's'}...`);
        setFixProgress(55);

        try {
          const result = await desktop.applyRepair({
            findingIds: targets.map((t) => t.finding.id),
            scanId: lastCompletedScanIdRef.current,
          });

          if (!result.ok) {
            setScanPhase('results');
            setFixProgress(0);
            setCurrentFixLabel('');
            pushToast(result.error || 'Repair could not be applied.', 'warning');
            return;
          }

          const fixedSet = new Set(result.fixedIds);
          const partialMap = result.partialResults || {};
          const partialKeys = Object.keys(partialMap);
          const remainingAfter = modules.reduce(
            (sum, m) =>
              sum +
              m.findings.filter((f) => !f.resolved && !fixedSet.has(f.id)).length,
            0
          );

          setModules((prev) =>
            prev.map((mod) => ({
              ...mod,
              findings: mod.findings.map((f) => {
                if (fixedSet.has(f.id)) {
                  return { ...f, resolved: true, selected: false, partialSummary: undefined };
                }
                if (partialMap[f.id]) {
                  return { ...f, resolved: false, partialSummary: partialMap[f.id] };
                }
                return f;
              }),
            }))
          );

          setFixProgress(100);
          setCurrentFixLabel('');
          setLastResolvedSummary({
            fixedCount: fixedSet.size,
            skippedCount: result.skippedIds.length,
            reclaimedMB: result.reclaimedMB,
          });

          setProofMetrics((prev) => ({
            ...prev,
            afterIssues: remainingAfter,
            reclaimedMB: Number((prev.reclaimedMB + result.reclaimedMB).toFixed(1)),
            filesRemoved: prev.filesRemoved + result.removedFiles,
          }));

          // Record reversible removed HKCU Run keys in Safe Undo
          if (Array.isArray(result.removedRunKeys)) {
            for (const key of result.removedRunKeys) {
              recordUndoEntry({
                kind: 'run-key-removed',
                title: `Removed orphaned Run key: ${key.name}`,
                detail: `HKCU\\Run -> ${key.command}`,
                canUndo: true,
                payload: { name: key.name, command: key.command },
              });
            }
          }

          if (result.removedFiles > 0) {
            recordUndoEntry({
              kind: 'file-cleanup',
              title: `Cleaned ${result.removedFiles.toLocaleString()} enumerated files`,
              detail: `Reclaimed ${formatStorageMB(result.reclaimedMB)}${result.lockedFiles > 0 ? ` (${result.lockedFiles} locked files skipped)` : ''}.`,
              canUndo: false,
            });
          }

          setHistory((prev) => {
            if (prev.length === 0) return prev;
            const [latest, ...rest] = prev;
            return [
              {
                ...latest,
                issuesFixed: latest.issuesFixed + fixedSet.size,
                spaceReclaimedMB: Number(
                  (latest.spaceReclaimedMB + result.reclaimedMB).toFixed(1)
                ),
              },
              ...rest,
            ];
          });

          setScanPhase(remainingAfter === 0 ? 'healthy' : 'results');
          await hydrateDiskFromDesktop();

          if (fixedSet.size === 0 && partialKeys.length > 0) {
            pushToast(
              `Partially cleaned (${formatStorageMB(result.reclaimedMB)} freed) — some files remained locked by running apps and stay open.`,
              'warning'
            );
          } else if (fixedSet.size === 0) {
            pushToast(
              `No items were fully cleaned (${result.skippedIds.length} skipped — files may be locked, drive offline, or manual-only).`,
              'warning'
            );
          } else if (result.skippedIds.length > 0 || partialKeys.length > 0) {
            pushToast(
              `Cleaned ${fixedSet.size} item${fixedSet.size === 1 ? '' : 's'} (${formatStorageMB(result.reclaimedMB)} freed); ${result.skippedIds.length} item${result.skippedIds.length === 1 ? '' : 's'} partial or skipped.`,
              'warning'
            );
          } else {
            pushToast(
              `Cleaned ${fixedSet.size} item${fixedSet.size === 1 ? '' : 's'}${result.reclaimedMB > 0 ? ` and reclaimed ${formatStorageMB(result.reclaimedMB)}` : ''}.`,
              'success'
            );
          }
        } catch {
          setScanPhase('results');
          setFixProgress(0);
          setCurrentFixLabel('');
          pushToast('Repair failed unexpectedly while communicating with Windows.', 'warning');
        }
        return;
      }

      // Browser Sample Preview Mode (honest sample notice)
      window.setTimeout(() => {
        const fixedSet = new Set(targets.map((t) => t.finding.id));
        const sampleMB = Number(
          targets.reduce((sum, t) => sum + (t.finding.sizeMB ?? 0), 0).toFixed(1)
        );
        const remainingAfter = modules.reduce(
          (sum, m) =>
            sum +
            m.findings.filter((f) => !f.resolved && !fixedSet.has(f.id)).length,
          0
        );

        setModules((prev) =>
          prev.map((mod) => ({
            ...mod,
            findings: mod.findings.map((f) =>
              fixedSet.has(f.id) ? { ...f, resolved: true, selected: false } : f
            ),
          }))
        );
        setFixProgress(100);
        setCurrentFixLabel('');
        setLastResolvedSummary({
          fixedCount: fixedSet.size,
          skippedCount: 0,
          reclaimedMB: sampleMB,
        });
        setProofMetrics((prev) => ({
          ...prev,
          afterIssues: remainingAfter,
          reclaimedMB: Number((prev.reclaimedMB + sampleMB).toFixed(1)),
        }));
        setScanPhase(remainingAfter === 0 ? 'healthy' : 'results');
        pushToast(
          `Sample preview updated (${fixedSet.size} sample item${fixedSet.size === 1 ? '' : 's'} marked resolved — no local files were modified).`,
          'info'
        );
      }, 450);
    },
    [clearTimers, hydrateDiskFromDesktop, modules, pushToast, recordUndoEntry, scanPhase]
  );

  // Fix 6: Ask for explicit pre-delete confirmation before repairing
  const requestRepair = useCallback(
    (targetIds?: string[]) => {
      if (scanPhase === 'scanning' || scanPhase === 'fixing') {
        pushToast('Wait for the active operation to complete first.', 'warning');
        return;
      }

      const targets = modules.flatMap((m) =>
        m.findings
          .filter((f) => !f.resolved && (targetIds ? targetIds.includes(f.id) : f.selected))
          .map((f) => f)
      );

      if (targets.length === 0) {
        pushToast('Select at least one finding to repair.', 'warning');
        return;
      }

      const hasRecycleBin = targets.some((t) => t.id === 'win-recycle-bin');
      const hasPermanentDelete = targets.some(
        (t) =>
          t.id === 'win-user-temp' ||
          t.id === 'win-crash-dumps' ||
          t.id === 'win-browser-cache' ||
          t.id === 'win-recycle-bin'
      );

      const details = targets.map(
        (t) => `${t.label} — ${t.impactLabel} (${t.location})`
      );
      if (hasRecycleBin) {
        details.push(
          'Recycle Bin notice: Emptying clears the ENTIRE current Windows Recycle Bin (including any items deleted after the scan).'
        );
      }

      setPendingConfirmation({
        kind: 'repair',
        title: `Confirm cleanup of ${targets.length} selected ${targets.length === 1 ? 'item' : 'items'}`,
        description: hasPermanentDelete
          ? 'CorePulse does NOT create a Windows System Restore point. Disclosed temp/cache files and the current Recycle Bin will be permanently deleted, while locked files are skipped safely.'
          : 'Review the exact findings below before applying changes to Windows.',
        details,
        confirmLabel: isDesktop ? 'Confirm & Clean' : 'Confirm Sample Preview',
        destructive: hasPermanentDelete,
        payload: { findingIds: targets.map((t) => t.id) },
      });
    },
    [isDesktop, modules, pushToast, scanPhase]
  );

  // Fix 3: Real Task Scheduler update with rollback on error
  const updateSchedule = useCallback(
    async (patch: Partial<ScanSchedule>) => {
      if (scheduleBusy) return;
      const prevSchedule = schedule;
      const nextSchedule: ScanSchedule = { ...prevSchedule, ...patch };
      const desktop = getDesktopBridge();

      if (!desktop?.isDesktop) {
        setSchedule(nextSchedule);
        pushToast(
          'Sample preview schedule updated (Windows Task Scheduler requires the desktop app).',
          'info'
        );
        return;
      }

      setScheduleBusy(true);
      try {
        const res = await desktop.setSchedule(nextSchedule);
        if (res.ok) {
          setSchedule(nextSchedule);
          pushToast(
            nextSchedule.enabled
              ? `Windows Task Scheduler job registered (${nextSchedule.frequency} at ${formatTime12(nextSchedule.time24)}${nextSchedule.pluggedInOnly ? ', AC power only' : ''}).`
              : 'Windows Task Scheduler job removed.',
            'success'
          );
        } else {
          // Keep previous state intact when create or delete fails
          setSchedule(prevSchedule);
          pushToast(
            res.error || 'Could not update Windows Task Scheduler. Previous state kept.',
            'warning'
          );
        }
      } catch {
        setSchedule(prevSchedule);
        pushToast('Failed to communicate with Windows Task Scheduler.', 'warning');
      } finally {
        setScheduleBusy(false);
      }
    },
    [pushToast, schedule, scheduleBusy]
  );

  // Activity Optimization Profiles (6 customizable presets + lossless baseline + tray sync)
  const applyPerformanceProfile = useCallback(
    async (profileId: PerformanceProfileId, overrideLevers?: OptimizationLevers) => {
      const profile = PERFORMANCE_PROFILES.find((p) => p.id === profileId);
      if (!profile || profileApplying || profileBaselineRestoring) return;

      const leversToApply = overrideLevers || customProfileLevers[profileId] || profile.defaultLevers;
      const previousProfile = activeProfile;
      setProfileApplying(profileId);
      const desktop = getDesktopBridge();

      try {
        if (desktop?.isDesktop) {
          const res = await desktop.applyOptimizationProfile({
            profileId,
            levers: leversToApply,
          });

          if (res.currentState) {
            setProfileSystemState(res.currentState);
            setActiveProfileLabel(res.currentState.powerSchemeName || null);
          }
          if (res.baseline !== undefined) {
            setProfileBaseline(res.baseline);
          }
          if (res.activeProfileId !== undefined) {
            setActiveProfile(res.activeProfileId);
          }
          if (res.customLevers) {
            setCustomProfileLevers(mergeCustomLevers(res.customLevers));
          }

          const report: ProfileExecutionReport = {
            ok: res.ok,
            status: res.status,
            kind: 'profile',
            profileId,
            title: profile.title,
            appliedCount: res.appliedCount ?? 0,
            failedCount: res.failedCount ?? 0,
            skippedCount: res.skippedCount ?? 0,
            steps: Array.isArray(res.steps) ? res.steps : [],
            timestamp: nowStamp(),
            error: res.error,
          };
          setLastProfileReport(report);

          if (report.appliedCount > 0) {
            const dnsApplied = report.steps.some(
              (s) => s.lever === 'flushDns' && s.status === 'applied'
            );
            recordUndoEntry({
              kind: 'power-profile',
              title: `${report.status === 'partial' ? 'Partially applied' : 'Activated'} ${profile.title}`,
              detail: `${report.appliedCount} lever${report.appliedCount === 1 ? '' : 's'} applied${report.failedCount > 0 ? `, ${report.failedCount} failed` : ''}${dnsApplied ? ' (DNS flush is one-shot)' : ''}.`,
              canUndo: true,
              payload: { previousProfile },
            });
          }

          if (res.status === 'applied') {
            pushToast(
              `${profile.title} active (${report.appliedCount} Windows lever${report.appliedCount === 1 ? '' : 's'} applied).`,
              'success'
            );
          } else if (res.status === 'partial') {
            pushToast(
              `${profile.title} partially applied: ${report.appliedCount} applied, ${report.failedCount} failed.`,
              'warning'
            );
          } else {
            pushToast(res.error || `Could not activate ${profile.title}.`, 'warning');
          }
        } else {
          // Browser Sample Preview Mode
          const currentSnap = profileSystemState || SAMPLE_PROFILE_SYSTEM_STATE;
          if (!profileBaseline) {
            setProfileBaseline({ ...currentSnap, capturedAt: new Date().toISOString() });
          }

          const steps: ProfileLeverStepResult[] = [];
          const nextState: ProfileSystemState = {
            ...currentSnap,
            capturedAt: new Date().toISOString(),
            timeouts: { ...currentSnap.timeouts },
            gameMode: { ...currentSnap.gameMode },
            transparency: { ...currentSnap.transparency },
          };

          if (leversToApply.powerPlan.enabled) {
            const planNames = {
              balanced: 'Balanced (Sample Preview)',
              'high-performance': 'High Performance (Sample Preview)',
              'power-saver': 'Power Saver (Sample Preview)',
            };
            nextState.powerTarget = leversToApply.powerPlan.target;
            nextState.powerSchemeName = planNames[leversToApply.powerPlan.target];
            steps.push({
              lever: 'powerPlan',
              label: 'Windows Power Plan',
              status: 'applied',
              detail: `Sample preview: ${planNames[leversToApply.powerPlan.target]}.`,
              reversible: true,
            });
          } else {
            steps.push({
              lever: 'powerPlan',
              label: 'Windows Power Plan',
              status: 'skipped',
              detail: 'Disabled in profile customization.',
              reversible: true,
            });
          }

          if (leversToApply.displaySleep.enabled) {
            nextState.timeouts = {
              monitorAcMin: leversToApply.displaySleep.monitorAcMin,
              standbyAcMin: leversToApply.displaySleep.standbyAcMin,
              monitorDcMin: leversToApply.displaySleep.monitorDcMin,
              standbyDcMin: leversToApply.displaySleep.standbyDcMin,
            };
            const fmt = (m: number) => (m === 0 ? 'Never' : `${m}m`);
            steps.push({
              lever: 'displaySleep',
              label: 'Display & Sleep Timeouts',
              status: 'applied',
              detail: `Sample preview: AC ${fmt(nextState.timeouts.monitorAcMin ?? 0)} / ${fmt(nextState.timeouts.standbyAcMin ?? 0)} · DC ${fmt(nextState.timeouts.monitorDcMin ?? 0)} / ${fmt(nextState.timeouts.standbyDcMin ?? 0)}.`,
              reversible: true,
            });
          } else {
            steps.push({
              lever: 'displaySleep',
              label: 'Display & Sleep Timeouts',
              status: 'skipped',
              detail: 'Disabled in profile customization.',
              reversible: true,
            });
          }

          if (leversToApply.gameMode.enabled) {
            nextState.gameMode = { exists: true, value: leversToApply.gameMode.value ? 1 : 0 };
            steps.push({
              lever: 'gameMode',
              label: 'Windows Game Mode',
              status: 'applied',
              detail: `Sample preview: Game Mode ${leversToApply.gameMode.value ? 'On' : 'Off'}.`,
              reversible: true,
            });
          } else {
            steps.push({
              lever: 'gameMode',
              label: 'Windows Game Mode',
              status: 'skipped',
              detail: 'Disabled in profile customization.',
              reversible: true,
            });
          }

          if (leversToApply.transparency.enabled) {
            nextState.transparency = {
              exists: true,
              value: leversToApply.transparency.value ? 1 : 0,
            };
            steps.push({
              lever: 'transparency',
              label: 'Visual Transparency',
              status: 'applied',
              detail: `Sample preview: Transparency ${leversToApply.transparency.value ? 'On' : 'Off'}.`,
              reversible: true,
            });
          } else {
            steps.push({
              lever: 'transparency',
              label: 'Visual Transparency',
              status: 'skipped',
              detail: 'Disabled in profile customization.',
              reversible: true,
            });
          }

          if (leversToApply.flushDns.enabled) {
            steps.push({
              lever: 'flushDns',
              label: 'DNS Resolver Cache Flush',
              status: 'applied',
              detail: 'Sample preview: DNS flush simulated (one-shot).',
              reversible: false,
            });
          } else {
            steps.push({
              lever: 'flushDns',
              label: 'DNS Resolver Cache Flush',
              status: 'skipped',
              detail: 'Not enabled for this profile.',
              reversible: false,
            });
          }

          const appliedCount = steps.filter((s) => s.status === 'applied').length;
          const skippedCount = steps.filter((s) => s.status === 'skipped').length;

          if (appliedCount === 0) {
            pushToast('Enable at least one optimization lever before applying this profile.', 'warning');
            return;
          }

          setProfileSystemState(nextState);
          setActiveProfile(profileId);
          setActiveProfileLabel(nextState.powerSchemeName);
          setLastProfileReport({
            ok: true,
            status: 'applied',
            kind: 'profile',
            profileId,
            title: profile.title,
            appliedCount,
            failedCount: 0,
            skippedCount,
            steps,
            timestamp: nowStamp(),
            error: null,
          });
          recordUndoEntry({
            kind: 'power-profile',
            title: `Sample preview profile: ${profile.title}`,
            detail: `${appliedCount} sample lever${appliedCount === 1 ? '' : 's'} simulated (browser preview only).`,
            canUndo: true,
            payload: { previousProfile },
          });
          pushToast(`Sample preview switched to ${profile.title}.`, 'info');
        }
      } finally {
        setProfileApplying(null);
      }
    },
    [
      activeProfile,
      customProfileLevers,
      profileApplying,
      profileBaseline,
      profileBaselineRestoring,
      profileSystemState,
      pushToast,
      recordUndoEntry,
    ]
  );

  const restoreProfileBaseline = useCallback(async () => {
    if (profileApplying || profileBaselineRestoring || !profileBaseline) return;
    setProfileBaselineRestoring(true);
    const desktop = getDesktopBridge();

    try {
      if (desktop?.isDesktop) {
        const res = await desktop.restoreProfileBaseline();
        if (res.currentState) {
          setProfileSystemState(res.currentState);
          setActiveProfileLabel(res.currentState.powerSchemeName || null);
        }
        if (res.baseline !== undefined) {
          setProfileBaseline(res.baseline);
        }
        if (res.activeProfileId !== undefined) {
          setActiveProfile(res.activeProfileId);
        }

        const report: ProfileExecutionReport = {
          ok: res.ok,
          status: res.status,
          kind: 'baseline',
          profileId: null,
          title: 'Original Windows Baseline',
          appliedCount: res.appliedCount ?? 0,
          failedCount: res.failedCount ?? 0,
          skippedCount: res.skippedCount ?? 0,
          steps: Array.isArray(res.steps) ? res.steps : [],
          timestamp: nowStamp(),
          error: res.error,
        };
        setLastProfileReport(report);

        if (res.ok) {
          recordUndoEntry({
            kind: 'power-profile',
            title: 'Restored Original Windows Baseline',
            detail: `Reverted ${report.appliedCount} original Windows settings (${res.currentState?.powerSchemeName || 'Original Power Plan'}).`,
            canUndo: false,
          });
          pushToast('Original Windows baseline restored.', 'success');
        } else {
          pushToast(
            res.error || 'Could not completely restore original Windows baseline.',
            'warning'
          );
        }
      } else {
        setProfileSystemState(profileBaseline);
        setActiveProfile(null);
        setActiveProfileLabel(profileBaseline.powerSchemeName);
        setProfileBaseline(null);
        setLastProfileReport({
          ok: true,
          status: 'applied',
          kind: 'baseline',
          profileId: null,
          title: 'Original Sample Baseline',
          appliedCount: 4,
          failedCount: 0,
          skippedCount: 0,
          steps: [
            {
              lever: 'powerPlan',
              label: 'Restore Power Plan',
              status: 'applied',
              detail: `Sample preview: Restored ${profileBaseline.powerSchemeName || 'Balanced'}.`,
              reversible: true,
            },
            {
              lever: 'displaySleep',
              label: 'Display & Sleep Timeouts',
              status: 'applied',
              detail: 'Sample preview: Restored pre-session AC/DC timeouts.',
              reversible: true,
            },
            {
              lever: 'gameMode',
              label: 'Windows Game Mode',
              status: 'applied',
              detail: 'Sample preview: Restored original Game Mode value.',
              reversible: true,
            },
            {
              lever: 'transparency',
              label: 'Visual Transparency',
              status: 'applied',
              detail: 'Sample preview: Restored original transparency value.',
              reversible: true,
            },
          ],
          timestamp: nowStamp(),
          error: null,
        });
        pushToast('Sample preview restored to pre-session baseline.', 'info');
      }
    } finally {
      setProfileBaselineRestoring(false);
    }
  }, [profileApplying, profileBaseline, profileBaselineRestoring, pushToast, recordUndoEntry]);

  const updateProfileLevers = useCallback(
    async (profileId: PerformanceProfileId, nextLevers: OptimizationLevers) => {
      setCustomProfileLevers((prev) => ({ ...prev, [profileId]: nextLevers }));
      const desktop = getDesktopBridge();
      if (desktop?.isDesktop) {
        const res = await desktop
          .saveProfileLevers({ profileId, levers: nextLevers })
          .catch(() => null);
        if (res?.ok && res.customLevers) {
          setCustomProfileLevers(mergeCustomLevers(res.customLevers));
        }
      }
    },
    []
  );

  const resetProfileLevers = useCallback(
    async (profileId: PerformanceProfileId) => {
      const preset = PERFORMANCE_PROFILES.find((p) => p.id === profileId);
      if (!preset) return;
      const cloned: OptimizationLevers = {
        powerPlan: { ...preset.defaultLevers.powerPlan },
        displaySleep: { ...preset.defaultLevers.displaySleep },
        gameMode: { ...preset.defaultLevers.gameMode },
        transparency: { ...preset.defaultLevers.transparency },
        flushDns: { ...preset.defaultLevers.flushDns },
      };
      setCustomProfileLevers((prev) => ({ ...prev, [profileId]: cloned }));
      const desktop = getDesktopBridge();
      if (desktop?.isDesktop) {
        const res = await desktop.resetProfileLevers({ profileId }).catch(() => null);
        if (res?.ok && res.customLevers) {
          setCustomProfileLevers(mergeCustomLevers(res.customLevers));
        }
      }
      pushToast(`Reset ${preset.title} levers to factory defaults.`, 'info');
    },
    [pushToast]
  );

  const updateTrayPrefs = useCallback(
    async (minimizeToTrayOnClose: boolean) => {
      setTrayPrefs({ minimizeToTrayOnClose });
      const desktop = getDesktopBridge();
      if (desktop?.isDesktop) {
        await desktop.setTrayPrefs({ minimizeToTrayOnClose }).catch(() => null);
      }
      pushToast(
        minimizeToTrayOnClose
          ? 'Closing the window will minimize CorePulse to the System Tray.'
          : 'Closing the window will exit CorePulse completely.',
        'info'
      );
    },
    [pushToast]
  );

  const minimizeToTray = useCallback(async () => {
    const desktop = getDesktopBridge();
    if (desktop?.isDesktop) {
      await desktop.minimizeToTray().catch(() => null);
    } else {
      pushToast(
        'System Tray minimization is available in the Windows desktop build.',
        'info'
      );
    }
  }, [pushToast]);

  const flushDnsCache = useCallback(async () => {
    const desktop = getDesktopBridge();
    if (desktop?.isDesktop) {
      const res = await desktop.flushDns().catch(() => ({ ok: false, error: 'IPC error' }));
      if (res.ok) {
        pushToast('Windows DNS resolver cache flushed.', 'success');
      } else {
        pushToast(res.error || 'Could not flush Windows DNS resolver cache.', 'warning');
      }
    } else {
      pushToast('Sample preview: ipconfig /flushdns executes in the Windows desktop app.', 'info');
    }
  }, [pushToast]);

  // Two-way live sync with Windows System Tray context menu actions
  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop?.isDesktop) return;

    const unsubState = desktop.onProfileStateChanged((event) => {
      if (event.source !== 'tray') return;
      if (event.kind === 'tray-prefs' && event.trayPrefs) {
        setTrayPrefs(event.trayPrefs);
        return;
      }
      if (event.kind === 'dns-flushed') {
        pushToast(
          event.result.ok
            ? 'DNS cache flushed from System Tray.'
            : event.result.error || 'DNS flush from System Tray failed.',
          event.result.ok ? 'success' : 'warning'
        );
        return;
      }
      if (event.kind === 'profile-applied') {
        const res = event.result;
        if (res.currentState) {
          setProfileSystemState(res.currentState);
          setActiveProfileLabel(res.currentState.powerSchemeName || null);
        }
        if (res.baseline !== undefined) setProfileBaseline(res.baseline);
        if (res.activeProfileId !== undefined) setActiveProfile(res.activeProfileId);
        if (res.customLevers) setCustomProfileLevers(mergeCustomLevers(res.customLevers));
        setLastProfileReport({
          ok: res.ok,
          status: res.status,
          kind: 'profile',
          profileId: res.profileId,
          title: res.profileTitle || 'Optimization Profile',
          appliedCount: res.appliedCount ?? 0,
          failedCount: res.failedCount ?? 0,
          skippedCount: res.skippedCount ?? 0,
          steps: Array.isArray(res.steps) ? res.steps : [],
          timestamp: nowStamp(),
          error: res.error,
        });
        return;
      }
      if (event.kind === 'baseline-restored') {
        const res = event.result;
        if (res.currentState) {
          setProfileSystemState(res.currentState);
          setActiveProfileLabel(res.currentState.powerSchemeName || null);
        }
        if (res.baseline !== undefined) setProfileBaseline(res.baseline);
        if (res.activeProfileId !== undefined) setActiveProfile(res.activeProfileId);
        setLastProfileReport({
          ok: res.ok,
          status: res.status,
          kind: 'baseline',
          profileId: null,
          title: 'Original Windows Baseline',
          appliedCount: res.appliedCount ?? 0,
          failedCount: res.failedCount ?? 0,
          skippedCount: res.skippedCount ?? 0,
          steps: Array.isArray(res.steps) ? res.steps : [],
          timestamp: nowStamp(),
          error: res.error,
        });
      }
    });

    const unsubNav = desktop.onTrayNavigate((event) => {
      if (event.section) {
        setActiveSection(event.section);
      }
      if (event.triggerScan) {
        startScan();
      }
    });

    return () => {
      unsubState();
      unsubNav();
    };
  }, [pushToast, startScan]);

  // Fix 9: Startup toggle via StartupApproved\Run — await IPC before updating UI
  const toggleStartupApp = useCallback(
    async (appId: string) => {
      const target = startupApps.find((a) => a.id === appId);
      if (!target) return;
      const nextEnabled = !target.enabled;
      const desktop = getDesktopBridge();

      if (desktop?.isDesktop) {
        const res = await desktop
          .toggleStartupApp({ name: target.name, enable: nextEnabled })
          .catch(() => ({ ok: false, error: 'IPC error' }));
        if (!res.ok) {
          pushToast(
            res.error || `Could not update Windows StartupApproved state for ${target.name}.`,
            'warning'
          );
          return;
        }
      }

      setStartupApps((prev) => {
        const updated = prev.map((a) =>
          a.id === appId ? { ...a, enabled: nextEnabled } : a
        );
        const disabledCount = updated.filter((a) => !a.enabled).length;
        setProofMetrics((pm) => ({
          ...pm,
          startupDisabledCount: disabledCount,
        }));
        return updated;
      });

      recordUndoEntry({
        kind: 'startup-toggle',
        title: `${nextEnabled ? 'Enabled' : 'Disabled'} startup: ${target.name}`,
        detail: isDesktop
          ? 'Updated Windows StartupApproved\\Run (HKCU\\Run entry preserved).'
          : 'Sample preview toggle (no Windows registry modified).',
        canUndo: true,
        payload: { appId, appName: target.name, previousEnabled: target.enabled },
      });

      pushToast(
        `${target.name} ${nextEnabled ? 'enabled' : 'disabled'} at Windows startup${isDesktop ? '' : ' (sample preview)'}.`,
        'info'
      );
    },
    [isDesktop, pushToast, recordUndoEntry, startupApps]
  );

  // Safe Undo — awaits real IPC before marking entry undone
  const undoAction = useCallback(
    async (entryId: string) => {
      const entry = undoLog.find((e) => e.id === entryId);
      if (!entry || !entry.canUndo || entry.undone) return;

      const desktop = getDesktopBridge();

      if (entry.kind === 'startup-toggle' && entry.payload) {
        const appId = String(entry.payload.appId || '');
        const appName = String(entry.payload.appName || '');
        const prevEnabled = Boolean(entry.payload.previousEnabled);

        if (desktop?.isDesktop) {
          const res = await desktop.toggleStartupApp({
            name: appName,
            enable: prevEnabled,
          });
          if (!res.ok) {
            pushToast(res.error || `Could not restore ${appName} startup state.`, 'warning');
            return;
          }
        }

        setStartupApps((prev) =>
          prev.map((a) => (a.id === appId ? { ...a, enabled: prevEnabled } : a))
        );
        setUndoLog((prev) =>
          prev.map((e) => (e.id === entryId ? { ...e, undone: true } : e))
        );
        pushToast(`Restored startup state for ${appName}.`, 'success');
      } else if (entry.kind === 'power-profile' && entry.payload) {
        const prevProfileId = entry.payload.previousProfile as PerformanceProfileId | null;
        if (!prevProfileId) {
          if (profileBaseline) {
            await restoreProfileBaseline();
            setUndoLog((prev) =>
              prev.map((e) => (e.id === entryId ? { ...e, undone: true } : e))
            );
          } else {
            pushToast('Original baseline has already been restored.', 'info');
          }
          return;
        }

        const meta = PERFORMANCE_PROFILES.find((p) => p.id === prevProfileId);
        if (!meta) return;

        if (desktop?.isDesktop) {
          const res = await desktop.applyOptimizationProfile({
            profileId: prevProfileId,
            levers: customProfileLevers[prevProfileId] || meta.defaultLevers,
          });
          if (res.currentState) {
            setProfileSystemState(res.currentState);
            setActiveProfileLabel(res.currentState.powerSchemeName || null);
          }
          if (!res.ok && res.status !== 'partial') {
            pushToast(res.error || 'Could not restore previous profile.', 'warning');
            return;
          }
        }

        setActiveProfile(prevProfileId);
        setUndoLog((prev) =>
          prev.map((e) => (e.id === entryId ? { ...e, undone: true } : e))
        );
        pushToast(`Restored profile to ${meta.title}.`, 'success');
      } else if (entry.kind === 'run-key-removed' && entry.payload) {
        const name = String(entry.payload.name || '');
        const command = String(entry.payload.command || '');

        if (desktop?.isDesktop) {
          const res = await desktop.restoreRunKey({ name, command });
          if (!res.ok) {
            pushToast(res.error || `Could not restore HKCU\\Run entry ${name}.`, 'warning');
            return;
          }
        }

        setUndoLog((prev) =>
          prev.map((e) => (e.id === entryId ? { ...e, undone: true } : e))
        );
        pushToast(`Restored HKCU\\Run entry "${name}".`, 'success');
      }
    },
    [customProfileLevers, profileBaseline, pushToast, restoreProfileBaseline, undoLog]
  );

  const clearUndoLog = useCallback(() => {
    setUndoLog([]);
    pushToast('Undo log cleared.', 'info');
  }, [pushToast]);

  // Execute disk target cleanup AFTER confirmation (Fix 6)
  const executeDiskClean = useCallback(
    async (targetId: string, label: string) => {
      const desktop = getDesktopBridge();

      if (desktop?.isDesktop) {
        const res = await desktop.cleanDiskTarget(targetId).catch(() => ({
          ok: false,
          partial: false,
          error: 'Could not clean selected disk target.',
          freedGB: 0,
          freedMB: 0,
          removedFiles: 0,
          skippedFiles: 0,
        }));

        if (res.freedMB > 0 || res.removedFiles > 0) {
          setProofMetrics((prev) => ({
            ...prev,
            reclaimedMB: Number((prev.reclaimedMB + res.freedMB).toFixed(1)),
            filesRemoved: prev.filesRemoved + res.removedFiles,
          }));
        }

        if (!res.ok) {
          if (res.partial && res.removedFiles > 0) {
            recordUndoEntry({
              kind: 'file-cleanup',
              title: `Partially cleaned ${label}`,
              detail: `${formatStorageMB(res.freedMB)} freed (${res.removedFiles.toLocaleString()} removed). ${res.error || ''}`,
              canUndo: false,
            });
          }
          pushToast(
            res.error || `No files could be removed from ${label}.`,
            'warning'
          );
          await hydrateDiskFromDesktop();
          return;
        }

        recordUndoEntry({
          kind: 'file-cleanup',
          title: `Cleaned ${label}`,
          detail: `Reclaimed ${formatStorageMB(res.freedMB)} (${res.removedFiles.toLocaleString()} items removed).`,
          canUndo: false,
        });

        await hydrateDiskFromDesktop();
        pushToast(
          `Cleaned ${label} — reclaimed ${formatStorageMB(res.freedMB)}.`,
          'success'
        );
        return;
      }

      // Browser Sample Preview Mode
      let sampleFreedGB = 0;
      setDiskCategories((prev) =>
        prev.map((cat) => {
          const folders = cat.folders.map((f) => {
            if (
              f.cleanable &&
              !f.cleaned &&
              (targetId === 'all' || f.id === targetId)
            ) {
              sampleFreedGB += f.sizeGB;
              return { ...f, sizeGB: 0, cleaned: true };
            }
            return f;
          });
          const newCatSize = Number(
            folders.reduce((sum, f) => sum + f.sizeGB, 0).toFixed(2)
          );
          return { ...cat, folders, sizeGB: newCatSize };
        })
      );
      pushToast(
        `Sample preview cleared ${label} (${sampleFreedGB.toFixed(2)} GB sample — no local files modified).`,
        'info'
      );
    },
    [hydrateDiskFromDesktop, pushToast, recordUndoEntry]
  );

  // Fix 6: Confirm before deleting disk folders
  const requestCleanDiskFolder = useCallback(
    (categoryId: string, folderId: string) => {
      const folder = diskCategories
        .find((c) => c.id === categoryId)
        ?.folders.find((f) => f.id === folderId);
      if (!folder || !folder.cleanable || folder.cleaned) return;

      const isRecycle = folder.id === 'f-temp-recycle';
      const details = [
        `Target: ${folder.path}`,
        `Estimated cleanable size: ${folder.sizeGB.toFixed(2)} GB${folder.capHit ? ' (file scan cap reached)' : ''}`,
      ];
      if (isRecycle) {
        details.push(
          'Warning: Emptying permanently clears the ENTIRE current Windows Recycle Bin, including items deleted after the scan.'
        );
      }

      setPendingConfirmation({
        kind: 'disk-clean',
        title: `Clean ${folder.name}?`,
        description: isRecycle
          ? 'CorePulse will permanently empty the current Windows Recycle Bin (no System Restore point is created).'
          : 'Files enumerated during the latest Drive C:\\ scan will be permanently deleted (CorePulse does not create a Windows System Restore point). Locked files are skipped safely.',
        details,
        confirmLabel: isDesktop
          ? isRecycle
            ? 'Empty Current Recycle Bin'
            : 'Delete Enumerated Files'
          : 'Clear Sample Preview',
        destructive: true,
        payload: { targetId: folder.id, label: folder.name },
      });
    },
    [diskCategories, isDesktop]
  );

  const requestCleanAllTempDisk = useCallback(() => {
    if (diskSummary.cleanableGB <= 0) return;
    setPendingConfirmation({
      kind: 'disk-clean',
      title: 'Clean all measured temp, cache, and current Recycle Bin?',
      description:
        'Enumerated temp/cache files from the latest Drive C:\\ scan AND the entire current Windows Recycle Bin (including items deleted after the scan) will be permanently deleted. Locked files are skipped safely.',
      details: [
        `Total measured cleanable size: ${diskSummary.cleanableGB.toFixed(2)} GB`,
        'Emptying the Recycle Bin clears the entire current Windows Recycle Bin.',
        'CorePulse does not create a Windows System Restore point.',
      ],
      confirmLabel: isDesktop ? 'Confirm & Clean All' : 'Clear Sample Preview',
      destructive: true,
      payload: { targetId: 'all', label: 'All Measured Temp & Cache' },
    });
  }, [diskSummary.cleanableGB, isDesktop]);

  // Differentiator 3: Large File Hunter
  const scanLargeFiles = useCallback(async () => {
    const desktop = getDesktopBridge();
    setLargeFilesScanning(true);
    try {
      if (desktop?.isDesktop) {
        const res = await desktop.scanLargeFiles(50);
        setLargeFiles(
          res.files.map((f) => ({
            id: f.id,
            name: f.name,
            path: f.path,
            folderLabel: f.folder,
            sizeMB: f.sizeMB,
            modifiedAt: f.modifiedAt.slice(0, 10),
            extension: f.extension,
          }))
        );
        pushToast(
          res.files.length > 0
            ? `Found ${res.files.length} files over 50 MB across user folders.`
            : 'No files over 50 MB found in Downloads, Videos, Desktop, or Documents.',
          'info'
        );
      } else {
        setLargeFiles(SAMPLE_LARGE_FILES);
        pushToast('Sample large files loaded (browser preview).', 'info');
      }
    } finally {
      setLargeFilesScanning(false);
    }
  }, [pushToast]);

  const trashLargeFile = useCallback(
    async (file: LargeFileItem) => {
      const desktop = getDesktopBridge();
      if (desktop?.isDesktop) {
        const res = await desktop.trashFile(file.path);
        if (!res.ok) {
          pushToast(res.error || 'Could not move file to Recycle Bin.', 'warning');
          return;
        }
        await hydrateDiskFromDesktop();
      }
      setLargeFiles((prev) => prev.filter((f) => f.id !== file.id));
      setProofMetrics((prev) => ({
        ...prev,
        reclaimedMB: Number((prev.reclaimedMB + file.sizeMB).toFixed(1)),
      }));
      recordUndoEntry({
        kind: 'large-file-trash',
        title: `Moved to Recycle Bin: ${file.name}`,
        detail: `${formatStorageMB(file.sizeMB)} from ${file.folderLabel}. Recoverable in Windows Recycle Bin.`,
        canUndo: false,
      });
      pushToast(
        `${file.name} moved to Recycle Bin${isDesktop ? '' : ' (sample preview)'}.`,
        'success'
      );
    },
    [hydrateDiskFromDesktop, isDesktop, pushToast, recordUndoEntry]
  );

  const revealLargeFile = useCallback(
    async (file: LargeFileItem) => {
      const desktop = getDesktopBridge();
      if (desktop?.isDesktop) {
        await desktop.showInFolder(file.path);
      } else {
        pushToast(`Sample preview path: ${file.path}`, 'info');
      }
    },
    [pushToast]
  );

  // Fix 2: Explicit confirmation dialog before terminating a process (single PID, no /T)
  const requestEndProcess = useCallback(
    (processId: string) => {
      const target = processes.find((p) => p.id === processId);
      if (!target || !target.canEndTask) return;

      setPendingConfirmation({
        kind: 'end-process',
        title: `End process "${target.name}"?`,
        description:
          'Any unsaved work in this application will be lost. CorePulse verifies the live process name immediately before terminating ONLY this single PID (child processes are not force-killed with /T).',
        details: [
          `Image Name: ${target.name}`,
          `Process ID (PID): ${target.pid ?? 'N/A'}`,
          `Memory Working Set: ${target.memoryMB.toLocaleString()} MB`,
        ],
        confirmLabel: isDesktop ? 'End Process' : 'End Sample Process',
        destructive: true,
        payload: { processId: target.id, pid: target.pid, name: target.name },
      });
    },
    [isDesktop, processes]
  );

  const executeEndProcess = useCallback(
    async (processId: string, pid: number | undefined, name: string) => {
      const desktop = getDesktopBridge();
      if (desktop?.isDesktop) {
        if (!pid) {
          pushToast('Missing process ID.', 'warning');
          return;
        }
        const res = await desktop.endProcess({ pid, name });
        if (!res.ok) {
          pushToast(res.error || `Could not terminate ${name} (PID ${pid}).`, 'warning');
          return;
        }
      }
      setProcesses((prev) => prev.filter((p) => p.id !== processId));
      pushToast(
        `Terminated ${name} (PID ${pid ?? '—'})${isDesktop ? '' : ' (sample preview)'}.`,
        'info'
      );
    },
    [isDesktop, pushToast]
  );

  const confirmPendingAction = useCallback(async () => {
    const current = pendingConfirmation;
    if (!current) return;
    setPendingConfirmation(null);

    if (current.kind === 'repair') {
      const ids = Array.isArray(current.payload.findingIds)
        ? (current.payload.findingIds as string[])
        : [];
      await executeRepair(ids);
    } else if (current.kind === 'disk-clean') {
      await executeDiskClean(
        String(current.payload.targetId || ''),
        String(current.payload.label || 'Selected Target')
      );
    } else if (current.kind === 'end-process') {
      await executeEndProcess(
        String(current.payload.processId || ''),
        typeof current.payload.pid === 'number' ? current.payload.pid : undefined,
        String(current.payload.name || '')
      );
    }
  }, [executeDiskClean, executeEndProcess, executeRepair, pendingConfirmation]);

  const cancelPendingAction = useCallback(() => {
    setPendingConfirmation(null);
  }, []);

  const relaunchAsAdmin = useCallback(async () => {
    const desktop = getDesktopBridge();
    if (!desktop?.isDesktop || relaunchBusy) return;
    setRelaunchBusy(true);
    try {
      const res = await desktop.relaunchAsAdmin();
      if (!res.ok) {
        pushToast(
          res.error || 'Administrator elevation was declined. Continuing as Standard User.',
          'warning'
        );
      }
    } catch {
      pushToast('Could not request Windows Administrator elevation.', 'warning');
    } finally {
      setRelaunchBusy(false);
    }
  }, [pushToast, relaunchBusy]);

  return {
    isDesktop,
    privilegeStatus,
    relaunchBusy,
    relaunchAsAdmin,
    activeSection,
    setActiveSection,
    scanPhase,
    scanProgress,
    currentScanLabel,
    filesScanned,
    fixProgress,
    currentFixLabel,
    modules,
    stats,
    schedule,
    scheduleBusy,
    scheduledHistory,
    updateSchedule,
    startupApps,
    toggleStartupApp,
    diskCategories,
    diskSummary,
    requestCleanDiskFolder,
    requestCleanAllTempDisk,
    telemetry,
    hardwareSpec,
    processes,
    monitorPaused,
    setMonitorPaused,
    requestEndProcess,
    activeProfile,
    activeProfileLabel,
    profileApplying,
    profileBaselineRestoring,
    profileStateRefreshing,
    profileSystemState,
    profileBaseline,
    customProfileLevers,
    lastProfileReport,
    dismissLastProfileReport: () => setLastProfileReport(null),
    trayPrefs,
    applyPerformanceProfile,
    restoreProfileBaseline,
    refreshProfileSystemState,
    updateProfileLevers,
    resetProfileLevers,
    updateTrayPrefs,
    minimizeToTray,
    flushDnsCache,
    batteryReport,
    batteryLoading,
    refreshBatteryHealth,
    largeFiles,
    largeFilesScanning,
    scanLargeFiles,
    trashLargeFile,
    revealLargeFile,
    undoLog,
    undoAction,
    clearUndoLog,
    proofMetrics,
    history,
    lastResolvedSummary,
    pendingConfirmation,
    confirmPendingAction,
    cancelPendingAction,
    toasts,
    dismissToast,
    startScan,
    cancelScan,
    toggleFinding,
    requestRepair,
  };
}
