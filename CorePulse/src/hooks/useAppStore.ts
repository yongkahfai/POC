import { useCallback, useEffect, useRef, useState } from 'react';
import { useBatteryStore } from './useBatteryStore';
import { useDiskStore } from './useDiskStore';
import { useRepairStore } from './useRepairStore';
import { useScheduleStore } from './useScheduleStore';
import { useScanStore } from './useScanStore';
import { useTelemetryStore } from './useTelemetryStore';
import { useToastStore } from './useToastStore';
import { useUndoStore } from './useUndoStore';
import { useProfileStore } from './useProfileStore';
import {
  DEFAULT_CUSTOM_LEVERS_MAP,
  formatStorageMB,
  formatTime12,
  getDesktopBridge,
  loadJson,
  mergeCustomLevers,
  nowStamp,
  PERFORMANCE_PROFILES,
  SAMPLE_BATTERY_REPORT,
  SAMPLE_DISK_CATEGORIES,
  SAMPLE_LARGE_FILES,
  SAMPLE_PREVIEW_FINDINGS,
  SAMPLE_PROCESSES,
  SAMPLE_PROFILE_SYSTEM_STATE,
  SAMPLE_STARTUP_APPS,
  SAMPLE_TELEMETRY,
  STORAGE_KEYS,
  UNSCANNED_MODULE_IDS,
  INITIAL_MODULES,
  INITIAL_SCHEDULE,
  INITIAL_HISTORY,
} from './storeUtils';
import {
  DiagnosticModule,
  LargeFileItem,
  ModuleCheckStatus,
  OptimizationLevers,
  PendingConfirmation,
  PerformanceProfileId,
  ProfileExecutionReport,
  ProfileLeverStepResult,
  ProfileSystemState,
  ScanHistoryEntry,
  ScanPhase,
  ScanSchedule,
  ScheduledScanHistoryEntry,
  StartupApp,
  TelemetryPoint,
  TrayPreferences,
  WorkspaceSection,
} from '../types/performance';

type HardwareSnapshot = {
  cpuSummary: string;
  totalMemGB: number;
  hostname: string;
};

export function useAppStore() {
  // ================= Domain stores =================
  const toast = useToastStore();
  const undo = useUndoStore();
  const scan = useScanStore();
  const telemetry = useTelemetryStore();
  const disk = useDiskStore();
  const battery = useBatteryStore();
  const scheduleStore = useScheduleStore();
  const repair = useRepairStore();
  const profile = useProfileStore();

  const { toasts, pushToast, dismissToast } = toast;
  const { undoLog, recordUndoEntry, setUndoLog } = undo;
  const {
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
  } = scan;
  const {
    telemetry: samples,
    setTelemetry: setTelemetryRaw,
    processes,
    setProcesses: setProcessesRaw,
    hardwareSpec,
    setHardwareSpec: setHardwareSpecRaw,
    monitorPaused,
    setMonitorPaused,
  } = telemetry;
  const {
    diskCategories,
    setDiskCategories: setDiskCategoriesRaw,
    diskSummary,
    largeFiles,
    setLargeFiles: setLargeFilesRaw,
    largeFilesScanning,
    setLargeFilesScanning,
    hydrateDiskFromDesktop,
  } = disk;
  const { batteryReport, batteryLoading, setBatteryReport: setBatteryReportRaw, setBatteryLoading } = battery;
  const {
    schedule,
    setSchedule: setScheduleRaw,
    scheduleBusy,
    setScheduleBusy: setScheduleBusyRaw,
    scheduledHistory,
    setScheduledHistory: setScheduledHistoryRaw,
  } = scheduleStore;
  const {
    fixProgress,
    setFixProgress: setFixProgressRaw,
    currentFixLabel,
    setCurrentFixLabel: setCurrentFixLabelRaw,
    pendingConfirmation,
    setPendingConfirmation: setPendingConfirmationRaw,
  } = repair;
  const {
    activeProfile,
    setActiveProfile: setActiveProfileRaw,
    activeProfileLabel,
    setActiveProfileLabel: setActiveProfileLabelRaw,
    profileApplying,
    setProfileApplying: setProfileApplyingRaw,
    profileBaselineRestoring,
    setProfileBaselineRestoring: setProfileBaselineRestoringRaw,
    profileStateRefreshing,
    setProfileStateRefreshing: setProfileStateRefreshingRaw,
    profileSystemState,
    setProfileSystemState: setProfileSystemStateRaw,
    profileBaseline,
    setProfileBaseline: setProfileBaselineRaw,
    customProfileLevers,
    setCustomProfileLevers: setCustomProfileLeversRaw,
    lastProfileReport,
    setLastProfileReport: setLastProfileReportRaw,
    trayPrefs,
    setTrayPrefs: setTrayPrefsRaw,
    dismissLastProfileReport,
  } = profile;

  // ================= App-level state =================
  const isDesktop = Boolean(getDesktopBridge()?.isDesktop);
  const [activeSection, setActiveSection] = useState<WorkspaceSection>('overview');
  const [privilegeStatus, setPrivilegeStatus] = useState<'administrator' | 'standard' | 'preview'>(
    () => (isDesktop ? 'standard' : 'preview')
  );
  const [relaunchBusy, setRelaunchBusy] = useState(false);
  const [startupApps, setStartupApps] = useState<StartupApp[]>(() =>
    isDesktop ? [] : SAMPLE_STARTUP_APPS
  );
  const [proofMetrics, setProofMetrics] = useState<{
    beforeIssues: number | null;
    afterIssues: number | null;
    reclaimedMB: number;
    filesRemoved: number;
    filesMovedToRecycleMB: number;
    startupDisabledCount: number;
    startupSavedSec: number | null;
  }>(() => ({
    beforeIssues: null,
    afterIssues: null,
    reclaimedMB: 0,
    filesRemoved: 0,
    filesMovedToRecycleMB: 0,
    startupDisabledCount: isDesktop
      ? 0
      : SAMPLE_STARTUP_APPS.filter((a) => !a.enabled).length,
    startupSavedSec: null,
  }));
  const [lastResolvedSummary, setLastResolvedSummary] = useState<{
    fixedCount: number;
    skippedCount: number;
    reclaimedMB: number;
  }>({ fixedCount: 0, skippedCount: 0, reclaimedMB: 0 });

  // ================= Refs =================
  const scanTimerRef = useRef<number | null>(null);
  const scanStartRef = useRef<number>(0);
  const scanTokenRef = useRef<number>(0);
  const lastCompletedScanIdRef = useRef<number | null>(null);
  const telemetryInFlightRef = useRef<boolean>(false);
  const lastSampleSeqRef = useRef<number>(0);

  // ================= clearUndoLog =================
  const clearUndoLog = useCallback(() => {
    setUndoLog([]);
    pushToast('Undo log cleared.', 'info');
  }, [setUndoLog, pushToast]);

  // ================= Persistence effects =================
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

  // ================= Timers =================
  const clearTimers = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  // ================= refreshBatteryHealth (declared early; used by hydration) =================
  const refreshBatteryHealth = useCallback(async () => {
    const desktop = getDesktopBridge();
    if (!desktop?.isDesktop) {
      setBatteryReportRaw(SAMPLE_BATTERY_REPORT);
      return;
    }
    setBatteryLoading(true);
    try {
      const res = await desktop.getBatteryHealth();
      if (res === null) {
        pushToast('Could not query Windows battery health.', 'warning');
      } else if (!res.hasBattery) {
        setBatteryReportRaw({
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

        setBatteryReportRaw({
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
  }, [setBatteryReportRaw, setBatteryLoading, pushToast]);

  // ================= restoreProfileBaseline (declared early; used by undoAction) =================
  const restoreProfileBaseline = useCallback(async (): Promise<{ ok: boolean; status: string; error?: string | null } | null> => {
    if (profileApplying || profileBaselineRestoring || !profileBaseline) return null;
    setProfileBaselineRestoringRaw(true);
    const desktop = getDesktopBridge();

    try {
      if (desktop?.isDesktop) {
        const res = await desktop.restoreProfileBaseline();
        if (res.currentState) {
          setProfileSystemStateRaw(res.currentState);
          setActiveProfileLabelRaw(res.currentState.powerSchemeName || null);
        }
        if (res.baseline !== undefined) {
          setProfileBaselineRaw(res.baseline);
        }
        if (res.activeProfileId !== undefined) {
          setActiveProfileRaw(res.activeProfileId);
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
        setLastProfileReportRaw(report);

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
        return { ok: res.ok, status: res.status, error: res.error };
      } else {
        setProfileSystemStateRaw(profileBaseline);
        setActiveProfileRaw(null);
        setActiveProfileLabelRaw(profileBaseline.powerSchemeName);
        setProfileBaselineRaw(null);
        setLastProfileReportRaw({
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
        return { ok: true, status: 'applied' };
      }
    } finally {
      setProfileBaselineRestoringRaw(false);
    }
  }, [
    profileApplying,
    profileBaseline,
    profileBaselineRestoring,
    pushToast,
    recordUndoEntry,
    setProfileBaselineRestoringRaw,
    setProfileSystemStateRaw,
    setActiveProfileLabelRaw,
    setActiveProfileRaw,
    setProfileBaselineRaw,
    setLastProfileReportRaw,
  ]);

  // ================= Safe Undo =================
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
            const res = await restoreProfileBaseline();
            if (res?.ok) {
              setUndoLog((prev) =>
                prev.map((e) => (e.id === entryId ? { ...e, undone: true } : e))
              );
              pushToast(`Restored profile to baseline.`, 'success');
            } else {
              pushToast(res?.error || 'Could not restore original baseline.', 'warning');
            }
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
            setProfileSystemStateRaw(res.currentState);
            setActiveProfileLabelRaw(res.currentState.powerSchemeName || null);
          }
          if (!res.ok) {
            pushToast(res.error || `Could not restore previous profile.`, 'warning');
            return;
          }
        }

        setActiveProfileRaw(prevProfileId);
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
    [
      customProfileLevers,
      profileBaseline,
      pushToast,
      restoreProfileBaseline,
      undoLog,
      setProfileSystemStateRaw,
      setActiveProfileLabelRaw,
      setActiveProfileRaw,
      setUndoLog,
      setStartupApps,
    ]
  );

  // ================= Hydration (desktop) =================
  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop?.isDesktop) return;

    let cancelled = false;
    const t0 = performance.now();

    const log = (label: string) => {
      try {
        console.log(`[CorePulse render] ${label}: ${(performance.now() - t0).toFixed(0)}ms`);
      } catch {}
    };

    const hydrateWave1 = async () => {
      const [priv, schedRes] = await Promise.all([
        desktop.getPrivilegeStatus().catch(() => null),
        desktop.getSchedule().catch(() => null),
      ]);
      if (cancelled) return;
      if (priv) {
        setPrivilegeStatus(priv.isAdmin ? 'administrator' : 'standard');
      }
      if (schedRes?.exists && schedRes.schedule) {
        setScheduleRaw(schedRes.schedule);
      } else if (schedRes && schedRes.ok !== false && !schedRes.exists) {
        setScheduleRaw((prev) => ({ ...prev, enabled: false }));
      }
      log('wave1: privilege + schedule');
    };

    const hydrateWave2 = async () => {
      const [realStartup, profileWs, schedHist] = await Promise.all([
        desktop.getStartupApps().catch(() => null),
        desktop.getProfileWorkspaceState().catch(() => null),
        desktop.getScheduledHistory().catch(() => []),
      ]);
      if (cancelled) return;

      if (Array.isArray(realStartup)) {
        setStartupApps(realStartup);
        const disabledCount = realStartup.filter((a) => !a.enabled).length;
        setProofMetrics((pm) => ({
          ...pm,
          startupDisabledCount: disabledCount,
          startupSavedSec: null,
        }));
      }

      if (profileWs?.ok) {
        setProfileSystemStateRaw(profileWs.currentState);
        setActiveProfileRaw(profileWs.activeProfileId);
        setActiveProfileLabelRaw(profileWs.currentState?.powerSchemeName || null);
        setProfileBaselineRaw(profileWs.baseline);
        if (profileWs.customLevers) {
          setCustomProfileLeversRaw(mergeCustomLevers(profileWs.customLevers));
        }
        if (profileWs.trayPrefs) {
          setTrayPrefsRaw(profileWs.trayPrefs);
        }
      } else {
        setActiveProfileRaw(null);
        setActiveProfileLabelRaw(null);
      }

      if (Array.isArray(schedHist)) {
        setScheduledHistoryRaw(schedHist);
      }
      log('wave2: startup + profile + history');
    };

    const hydrateWave3 = async () => {
      await hydrateDiskFromDesktop();
      await refreshBatteryHealth();
      log('wave3: disk + battery');
      log('hydration complete');
    };

    hydrateWave1();
    setTimeout(hydrateWave2, 100);
    setTimeout(hydrateWave3, 250);
    return () => {
      cancelled = true;
    };
  }, [hydrateDiskFromDesktop, refreshBatteryHealth]);

  // ================= Telemetry loop =================
  useEffect(() => {
    const shouldSample = activeSection === 'monitor' && !monitorPaused;
    if (!shouldSample) return;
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

          setHardwareSpecRaw({
            cpuSummary: `${sample.cpuModel} (${sample.cpuCores} Logical Cores)`,
            totalMemGB: sample.totalMemGB,
            hostname: sample.hostname,
          });

          setTelemetryRaw((prev) => [
            ...prev.slice(-19),
            {
              time: label,
              cpu: sample.cpu,
              memory: sample.memory,
              diskMBs: sample.diskMBs,
              networkMbps: sample.networkMbps,
            },
          ]);

          setProcessesRaw(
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

      // Browser preview mode
      setTelemetryRaw((prev) => {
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
  }, [activeSection, monitorPaused]);

  // ================= startScan =================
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
  }, [
    clearTimers,
    isDesktop,
    pushToast,
    scanPhase,
    setModules,
    setFilesScanned,
    setScanProgress,
    setCurrentScanLabel,
    setScanPhase,
    setProofMetrics,
    setHistory,
  ]);

  // ================= cancelScan =================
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
  }, [clearTimers, pushToast, setScanPhase, setScanProgress, setCurrentScanLabel]);

  // ================= executeRepair =================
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
      setFixProgressRaw(20);
      setCurrentFixLabelRaw('Verifying disclosed cleanup targets...');

      const desktop = getDesktopBridge();

      if (desktop?.isDesktop) {
        setCurrentFixLabelRaw(
          `Applying ${targets.length} verified repair action${targets.length === 1 ? '' : 's'}...`
        );
        setFixProgressRaw(55);

        try {
          const result = await desktop.applyRepair({
            findingIds: targets.map((t) => t.finding.id),
            scanId: lastCompletedScanIdRef.current,
          });

          if (!result.ok) {
            setScanPhase('results');
            setFixProgressRaw(0);
            setCurrentFixLabelRaw('');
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

          setFixProgressRaw(100);
          setCurrentFixLabelRaw('');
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
          setFixProgressRaw(0);
          setCurrentFixLabelRaw('');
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
        setFixProgressRaw(100);
        setCurrentFixLabelRaw('');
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
    [
      clearTimers,
      hydrateDiskFromDesktop,
      modules,
      pushToast,
      recordUndoEntry,
      scanPhase,
      setFixProgressRaw,
      setCurrentFixLabelRaw,
      setScanPhase,
      setModules,
      setLastResolvedSummary,
      setProofMetrics,
      setHistory,
      formatStorageMB,
    ]
  );

  // ================= requestRepair =================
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

      setPendingConfirmationRaw({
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
    [isDesktop, modules, pushToast, scanPhase, setPendingConfirmationRaw]
  );

  // ================= executeDiskClean =================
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
      setDiskCategoriesRaw((prev) =>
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
    [
      hydrateDiskFromDesktop,
      pushToast,
      recordUndoEntry,
      setDiskCategoriesRaw,
      formatStorageMB,
      setProofMetrics,
    ]
  );

  // ================= requestCleanDiskFolder =================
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

      setPendingConfirmationRaw({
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
    [diskCategories, isDesktop, setPendingConfirmationRaw]
  );

  // ================= requestCleanAllTempDisk =================
  const requestCleanAllTempDisk = useCallback(() => {
    if (diskSummary.cleanableGB <= 0) return;
    setPendingConfirmationRaw({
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
  }, [diskSummary.cleanableGB, isDesktop, setPendingConfirmationRaw]);

  // ================= scanLargeFiles =================
  const scanLargeFiles = useCallback(async () => {
    const desktop = getDesktopBridge();
    setLargeFilesScanning(true);
    try {
      if (desktop?.isDesktop) {
        const res = await desktop.scanLargeFiles(50);
        setLargeFilesRaw(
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
        setLargeFilesRaw(SAMPLE_LARGE_FILES);
        pushToast('Sample large files loaded (browser preview).', 'info');
      }
    } finally {
      setLargeFilesScanning(false);
    }
  }, [pushToast, setLargeFilesRaw, setLargeFilesScanning]);

  // ================= trashLargeFile =================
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
      setLargeFilesRaw((prev) => prev.filter((f) => f.id !== file.id));
      setProofMetrics((prev) => ({
        ...prev,
        filesMovedToRecycleMB: Number((prev.filesMovedToRecycleMB + file.sizeMB).toFixed(1)),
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
    [hydrateDiskFromDesktop, isDesktop, pushToast, recordUndoEntry, setLargeFilesRaw, setProofMetrics, formatStorageMB]
  );

  // ================= revealLargeFile =================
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

  // ================= requestEndProcess =================
  const requestEndProcess = useCallback(
    (processId: string) => {
      const target = processes.find((p) => p.id === processId);
      if (!target || !target.canEndTask) return;

      setPendingConfirmationRaw({
        kind: 'end-process',
        title: `End process "${target.name}"?`,
        description:
          'CorePulse first requests a graceful close so the app can shut down cleanly, then re-verifies the live PID before force-closing ONLY this single PID if it does not respond (child processes are never killed with /T). Unsaved work may be lost.',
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
    [isDesktop, processes, setPendingConfirmationRaw]
  );

  // ================= executeEndProcess =================
  const executeEndProcess = useCallback(
    async (processId: string, pid: number | undefined, name: string) => {
      const desktop = getDesktopBridge();
      let gracefulClosed = false;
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
        gracefulClosed = Boolean(res.graceful);
      }
      setProcessesRaw((prev) => prev.filter((p) => p.id !== processId));
      pushToast(
        isDesktop
          ? `${gracefulClosed ? 'Closed' : 'Force-closed'} ${name} (PID ${pid ?? '—'}).`
          : `Terminated ${name} (PID ${pid ?? '—'}) (sample preview).`,
        'info'
      );
    },
    [isDesktop, pushToast, setProcessesRaw]
  );

  // ================= confirmPendingAction / cancelPendingAction =================
  const confirmPendingAction = useCallback(async () => {
    const current = pendingConfirmation;
    if (!current) return;
    setPendingConfirmationRaw(null);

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
  }, [executeDiskClean, executeEndProcess, executeRepair, pendingConfirmation, setPendingConfirmationRaw]);

  const cancelPendingAction = useCallback(() => {
    setPendingConfirmationRaw(null);
  }, [setPendingConfirmationRaw]);

  // ================= relaunchAsAdmin =================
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
  }, [pushToast, relaunchBusy, setRelaunchBusy]);

  // ================= updateSchedule =================
  const updateSchedule = useCallback(
    async (patch: Partial<ScanSchedule>) => {
      if (scheduleBusy) return;
      const prevSchedule = schedule;
      const nextSchedule: ScanSchedule = { ...prevSchedule, ...patch };
      const desktop = getDesktopBridge();

      if (!desktop?.isDesktop) {
        setScheduleRaw(nextSchedule);
        pushToast(
          'Sample preview schedule updated (Windows Task Scheduler requires the desktop app).',
          'info'
        );
        return;
      }

      setScheduleBusyRaw(true);
      try {
        const res = await desktop.setSchedule(nextSchedule);
        if (res.ok) {
          setScheduleRaw(nextSchedule);
          pushToast(
            nextSchedule.enabled
              ? `Windows Task Scheduler job registered (${nextSchedule.frequency} at ${formatTime12(nextSchedule.time24)}${nextSchedule.pluggedInOnly ? ', AC power only' : ''}).`
              : 'Windows Task Scheduler job removed.',
            'success'
          );
        } else {
          setScheduleRaw(prevSchedule);
          pushToast(
            res.error || 'Could not update Windows Task Scheduler. Previous state kept.',
            'warning'
          );
        }
      } catch {
        setScheduleRaw(prevSchedule);
        pushToast('Failed to communicate with Windows Task Scheduler.', 'warning');
      } finally {
        setScheduleBusyRaw(false);
      }
    },
    [pushToast, schedule, scheduleBusy, setScheduleRaw, setScheduleBusyRaw, formatTime12]
  );

  // ================= refreshProfileSystemState =================
  const refreshProfileSystemState = useCallback(async () => {
    const desktop = getDesktopBridge();
    if (!desktop?.isDesktop) {
      pushToast('Sample Preview state refreshed (run on Windows for live OS queries).', 'info');
      return;
    }
    setProfileStateRefreshingRaw(true);
    try {
      const ws = await desktop.getProfileWorkspaceState();
      if (ws?.ok) {
        setProfileSystemStateRaw(ws.currentState);
        setActiveProfileRaw(ws.activeProfileId);
        setActiveProfileLabelRaw(ws.currentState?.powerSchemeName || null);
        setProfileBaselineRaw(ws.baseline);
        if (ws.customLevers) {
          setCustomProfileLeversRaw(mergeCustomLevers(ws.customLevers));
        }
        if (ws.trayPrefs) {
          setTrayPrefsRaw(ws.trayPrefs);
        }
      }
    } catch {
      pushToast('Could not refresh live Windows profile state.', 'warning');
    } finally {
      setProfileStateRefreshingRaw(false);
    }
  }, [
    pushToast,
    setProfileStateRefreshingRaw,
    setProfileSystemStateRaw,
    setActiveProfileRaw,
    setActiveProfileLabelRaw,
    setProfileBaselineRaw,
    setCustomProfileLeversRaw,
    setTrayPrefsRaw,
  ]);

  // ================= applyPerformanceProfile =================
  const applyPerformanceProfile = useCallback(
    async (profileId: PerformanceProfileId, overrideLevers?: OptimizationLevers) => {
      const profileMeta = PERFORMANCE_PROFILES.find((p) => p.id === profileId);
      if (!profileMeta || profileApplying || profileBaselineRestoring) return;

      const leversToApply = overrideLevers || customProfileLevers[profileId] || profileMeta.defaultLevers;
      const previousProfile = activeProfile;
      setProfileApplyingRaw(profileId);
      const desktop = getDesktopBridge();

      try {
        if (desktop?.isDesktop) {
          const res = await desktop.applyOptimizationProfile({
            profileId,
            levers: leversToApply,
          });

          if (res.currentState) {
            setProfileSystemStateRaw(res.currentState);
            setActiveProfileLabelRaw(res.currentState.powerSchemeName || null);
          }
          if (res.baseline !== undefined) {
            setProfileBaselineRaw(res.baseline);
          }
          if (res.activeProfileId !== undefined) {
            setActiveProfileRaw(res.activeProfileId);
          }
          if (res.customLevers) {
            setCustomProfileLeversRaw(mergeCustomLevers(res.customLevers));
          }

          const report: ProfileExecutionReport = {
            ok: res.ok,
            status: res.status,
            kind: 'profile',
            profileId,
            title: profileMeta.title,
            appliedCount: res.appliedCount ?? 0,
            failedCount: res.failedCount ?? 0,
            skippedCount: res.skippedCount ?? 0,
            steps: Array.isArray(res.steps) ? res.steps : [],
            timestamp: nowStamp(),
            error: res.error,
          };
          setLastProfileReportRaw(report);

          if (report.appliedCount > 0) {
            const dnsApplied = report.steps.some(
              (s) => s.lever === 'flushDns' && s.status === 'applied'
            );
            recordUndoEntry({
              kind: 'power-profile',
              title: `${report.status === 'partial' ? 'Partially applied' : 'Activated'} ${profileMeta.title}`,
              detail: `${report.appliedCount} lever${report.appliedCount === 1 ? '' : 's'} applied${report.failedCount > 0 ? `, ${report.failedCount} failed` : ''}${dnsApplied ? ' (DNS flush is one-shot)' : ''}.`,
              canUndo: true,
              payload: { previousProfile },
            });
          }

          if (res.status === 'applied') {
            pushToast(
              `${profileMeta.title} active (${report.appliedCount} Windows lever${report.appliedCount === 1 ? '' : 's'} applied).`,
              'success'
            );
          } else if (res.status === 'partial') {
            pushToast(
              `${profileMeta.title} partially applied: ${report.appliedCount} applied, ${report.failedCount} failed.`,
              'warning'
            );
          } else {
            pushToast(res.error || `Could not activate ${profileMeta.title}.`, 'warning');
          }
        } else {
          // Browser Sample Preview Mode
          const currentSnap = profileSystemState || SAMPLE_PROFILE_SYSTEM_STATE;
          if (!profileBaseline) {
            setProfileBaselineRaw({ ...currentSnap, capturedAt: new Date().toISOString() });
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

          setProfileSystemStateRaw(nextState);
          setActiveProfileRaw(profileId);
          setActiveProfileLabelRaw(nextState.powerSchemeName);
          setLastProfileReportRaw({
            ok: true,
            status: 'applied',
            kind: 'profile',
            profileId,
            title: profileMeta.title,
            appliedCount,
            failedCount: 0,
            skippedCount,
            steps,
            timestamp: nowStamp(),
            error: null,
          });
          recordUndoEntry({
            kind: 'power-profile',
            title: `Sample preview profile: ${profileMeta.title}`,
            detail: `${appliedCount} sample lever${appliedCount === 1 ? '' : 's'} simulated (browser preview only).`,
            canUndo: true,
            payload: { previousProfile },
          });
          pushToast(`Sample preview switched to ${profileMeta.title}.`, 'info');
        }
      } finally {
        setProfileApplyingRaw(null);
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
      setProfileApplyingRaw,
      setProfileSystemStateRaw,
      setActiveProfileLabelRaw,
      setProfileBaselineRaw,
      setActiveProfileRaw,
      setCustomProfileLeversRaw,
      setLastProfileReportRaw,
    ]
  );

  // ================= updateProfileLevers =================
  const updateProfileLevers = useCallback(
    async (profileId: PerformanceProfileId, nextLevers: OptimizationLevers) => {
      if (profileApplying) {
        pushToast('Wait for the current profile apply to finish before changing levers.', 'warning');
        return;
      }
      const prevLevers = customProfileLevers[profileId];
      setCustomProfileLeversRaw((prev) => ({ ...prev, [profileId]: nextLevers }));
      const desktop = getDesktopBridge();
      if (desktop?.isDesktop) {
        const res = await desktop
          .saveProfileLevers({ profileId, levers: nextLevers })
          .catch(() => null);
        if (res?.ok && res.customLevers) {
          setCustomProfileLeversRaw(mergeCustomLevers(res.customLevers));
        } else {
          setCustomProfileLeversRaw((prev) => ({ ...prev, [profileId]: prevLevers }));
          pushToast('Could not save profile levers. Changes reverted.', 'warning');
        }
      }
    },
    [customProfileLevers, profileApplying, pushToast, setCustomProfileLeversRaw]
  );

  // ================= resetProfileLevers =================
  const resetProfileLevers = useCallback(
    async (profileId: PerformanceProfileId) => {
      const preset = PERFORMANCE_PROFILES.find((p) => p.id === profileId);
      if (!preset) return;
      if (profileApplying) {
        pushToast('Wait for the current profile apply to finish before resetting levers.', 'warning');
        return;
      }
      const prevLevers = customProfileLevers[profileId];
      const cloned: OptimizationLevers = {
        powerPlan: { ...preset.defaultLevers.powerPlan },
        displaySleep: { ...preset.defaultLevers.displaySleep },
        gameMode: { ...preset.defaultLevers.gameMode },
        transparency: { ...preset.defaultLevers.transparency },
        flushDns: { ...preset.defaultLevers.flushDns },
      };
      setCustomProfileLeversRaw((prev) => ({ ...prev, [profileId]: cloned }));
      const desktop = getDesktopBridge();
      if (desktop?.isDesktop) {
        const res = await desktop.resetProfileLevers({ profileId }).catch(() => null);
        if (res?.ok && res.customLevers) {
          setCustomProfileLeversRaw(mergeCustomLevers(res.customLevers));
          pushToast(`Reset ${preset.title} levers to factory defaults.`, 'info');
        } else {
          setCustomProfileLeversRaw((prev) => ({ ...prev, [profileId]: prevLevers }));
          pushToast(`Could not reset ${preset.title} levers. Changes reverted.`, 'warning');
        }
      } else {
        pushToast(`Reset ${preset.title} levers to factory defaults.`, 'info');
      }
    },
    [customProfileLevers, profileApplying, pushToast, setCustomProfileLeversRaw]
  );

  // ================= updateTrayPrefs =================
  const updateTrayPrefs = useCallback(
    async (minimizeToTrayOnClose: boolean) => {
      const prev = trayPrefs.minimizeToTrayOnClose;
      setTrayPrefsRaw({ minimizeToTrayOnClose });
      const desktop = getDesktopBridge();
      if (desktop?.isDesktop) {
        const res = await desktop.setTrayPrefs({ minimizeToTrayOnClose }).catch(() => null);
        if (!res?.ok) {
          setTrayPrefsRaw({ minimizeToTrayOnClose: prev });
          pushToast('Could not save tray preference. Reverted.', 'warning');
          return;
        }
      }
      pushToast(
        minimizeToTrayOnClose
          ? 'Closing the window will minimize CorePulse to the System Tray.'
          : 'Closing the window will exit CorePulse completely.',
        'info'
      );
    },
    [pushToast, trayPrefs, setTrayPrefsRaw]
  );

  // ================= minimizeToTray =================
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

  // ================= flushDnsCache =================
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

  // ================= toggleStartupApp =================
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
    [isDesktop, pushToast, recordUndoEntry, startupApps, setStartupApps, setProofMetrics]
  );

  // ================= Tray two-way sync =================
  useEffect(() => {
    const desktop = getDesktopBridge();
    if (!desktop?.isDesktop) return;

    const unsubState = desktop.onProfileStateChanged((event: any) => {
      if (event.source !== 'tray') return;
      if (event.kind === 'tray-prefs' && event.trayPrefs) {
        setTrayPrefsRaw(event.trayPrefs);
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
          setProfileSystemStateRaw(res.currentState);
          setActiveProfileLabelRaw(res.currentState.powerSchemeName || null);
        }
        if (res.baseline !== undefined) setProfileBaselineRaw(res.baseline);
        if (res.activeProfileId !== undefined) setActiveProfileRaw(res.activeProfileId);
        if (res.customLevers) setCustomProfileLeversRaw(mergeCustomLevers(res.customLevers));
        setLastProfileReportRaw({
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
          setProfileSystemStateRaw(res.currentState);
          setActiveProfileLabelRaw(res.currentState.powerSchemeName || null);
        }
        if (res.baseline !== undefined) setProfileBaselineRaw(res.baseline);
        if (res.activeProfileId !== undefined) setActiveProfileRaw(res.activeProfileId);
        setLastProfileReportRaw({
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

    const unsubNav = desktop.onTrayNavigate((event: any) => {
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
  }, [
    pushToast,
    startScan,
    setTrayPrefsRaw,
    setProfileSystemStateRaw,
    setActiveProfileLabelRaw,
    setProfileBaselineRaw,
    setActiveProfileRaw,
    setCustomProfileLeversRaw,
    setLastProfileReportRaw,
    setActiveSection,
  ]);

  // ================= Return combined API =================
  return {
    // app-level
    isDesktop,
    privilegeStatus,
    setPrivilegeStatus,
    relaunchBusy,
    relaunchAsAdmin,
    activeSection,
    setActiveSection,
    startupApps,
    toggleStartupApp,
    // scan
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
    // disk
    diskCategories,
    diskSummary,
    largeFiles,
    largeFilesScanning,
    requestCleanDiskFolder,
    requestCleanAllTempDisk,
    scanLargeFiles,
    trashLargeFile,
    revealLargeFile,
    // telemetry
    telemetry: samples,
    hardwareSpec,
    processes,
    monitorPaused,
    setMonitorPaused,
    requestEndProcess,
    // profile
    activeProfile,
    activeProfileLabel,
    profileApplying,
    profileBaselineRestoring,
    profileStateRefreshing,
    profileSystemState,
    profileBaseline,
    customProfileLevers,
    lastProfileReport,
    dismissLastProfileReport,
    trayPrefs,
    applyPerformanceProfile,
    restoreProfileBaseline,
    refreshProfileSystemState,
    updateProfileLevers,
    resetProfileLevers,
    updateTrayPrefs,
    minimizeToTray,
    flushDnsCache,
    // battery
    batteryReport,
    batteryLoading,
    refreshBatteryHealth,
    // repair
    pendingConfirmation,
    confirmPendingAction,
    cancelPendingAction,
    executeRepair,
    requestRepair,
    executeDiskClean,
    // undo
    undoLog,
    undoAction,
    clearUndoLog,
    // proof / history
    proofMetrics,
    history,
    lastResolvedSummary,
    // toast
    toasts,
    dismissToast,
    // scan actions exposed
    startScan,
    cancelScan,
    toggleFinding,
  };
}
