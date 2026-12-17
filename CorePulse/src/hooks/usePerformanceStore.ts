import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  INITIAL_DIAGNOSTIC_MODULES,
  INITIAL_DISK_CATEGORIES,
  INITIAL_PROCESSES,
  INITIAL_SCHEDULE,
  INITIAL_STARTUP_APPS,
  TOTAL_DISK_GB,
} from '../data/diagnosticsData';
import { NativeDiskInfo } from '../types/desktop';
import {
  ActiveProcess,
  DiagnosticModule,
  DiskCategory,
  ScanHistoryEntry,
  ScanPhase,
  ScanSchedule,
  StartupApp,
  TelemetryPoint,
  ToastMessage,
} from '../types/performance';

const STORAGE_KEYS = {
  schedule: 'corepulse_schedule_v1',
  history: 'corepulse_history_v1',
  startup: 'corepulse_startup_v1',
  disk: 'corepulse_disk_v1',
} as const;

const PROTECTED_WIN_PROCS = new Set([
  'system',
  'smss',
  'csrss',
  'wininit',
  'services',
  'lsass',
  'winlogon',
  'svchost',
  'dwm',
  'explorer',
  'msmpeng',
  'corepulse smart performance',
]);

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorage<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in restricted sandboxes
  }
}

function cloneModules(): DiagnosticModule[] {
  return INITIAL_DIAGNOSTIC_MODULES.map((mod) => ({
    ...mod,
    findings: mod.findings.map((f) => ({ ...f })),
  }));
}

function buildEmptyModules(): DiagnosticModule[] {
  return INITIAL_DIAGNOSTIC_MODULES.map((mod) => ({
    ...mod,
    findings: [],
  }));
}

function mapNativeDiskToCategories(info: NativeDiskInfo): DiskCategory[] {
  const tempTotal = Number(
    (info.userTempGB + info.crashGB + info.recycleGB + info.browserGB).toFixed(2)
  );
  const nonTempUsed = Number(Math.max(0, info.usedGB - tempTotal).toFixed(1));
  const osShare = Number(Math.min(nonTempUsed, Math.max(35, nonTempUsed * 0.28)).toFixed(1));
  const appsAndUser = Number(Math.max(0, nonTempUsed - osShare).toFixed(1));

  return [
    {
      id: 'disk-apps',
      name: 'Installed Apps, Games & User Files',
      description: 'Applications, workspaces, documents, and media stored on Drive C:\\',
      color: '#3B82F6',
      sizeGB: appsAndUser,
      cleanable: false,
      folders: [
        {
          id: 'f-prog',
          name: 'Programs & User Data',
          path: 'C:\\Program Files · C:\\Users',
          sizeGB: appsAndUser,
          cleanable: false,
          cleaned: false,
        },
      ],
    },
    {
      id: 'disk-system',
      name: 'Windows OS & Reserved',
      description: 'Core operating system, drivers, and system pagefile',
      color: '#6366F1',
      sizeGB: osShare,
      cleanable: false,
      folders: [
        {
          id: 'f-win',
          name: 'Windows System Files',
          path: 'C:\\Windows',
          sizeGB: osShare,
          cleanable: false,
          cleaned: false,
        },
      ],
    },
    {
      id: 'disk-temp',
      name: 'Temporary & Cache Files',
      description: 'Safe-to-remove Windows temp folders, Recycle Bin, and browser caches',
      color: '#F59E0B',
      sizeGB: tempTotal,
      cleanable: true,
      folders: [
        {
          id: 'f-temp-win',
          name: 'User & Windows Temp + Crash Dumps',
          path: '%TEMP% · C:\\Windows\\Temp',
          sizeGB: Number((info.userTempGB + info.crashGB).toFixed(2)),
          cleanable: true,
          cleaned: info.userTempGB + info.crashGB <= 0.01,
        },
        {
          id: 'f-temp-recycle',
          name: 'Windows Recycle Bin',
          path: 'C:\\$Recycle.Bin',
          sizeGB: info.recycleGB,
          cleanable: true,
          cleaned: info.recycleGB <= 0.01,
        },
        {
          id: 'f-temp-shader',
          name: 'Edge, Chrome & Brave Caches',
          path: '%LOCALAPPDATA%\\...\\Cache_Data',
          sizeGB: info.browserGB,
          cleanable: true,
          cleaned: info.browserGB <= 0.01,
        },
      ],
    },
  ];
}

function buildInitialTelemetry(): TelemetryPoint[] {
  const points: TelemetryPoint[] = [];
  const now = Date.now();
  let cpu = 24;
  let memory = 56;
  let disk = 12;
  let net = 18;

  for (let i = 23; i >= 0; i--) {
    const d = new Date(now - i * 1000);
    cpu = Math.max(8, Math.min(82, cpu + (Math.random() - 0.48) * 9));
    memory = Math.max(38, Math.min(84, memory + (Math.random() - 0.5) * 2.4));
    disk = Math.max(2, Math.min(95, disk + (Math.random() - 0.5) * 14));
    net = Math.max(1, Math.min(120, net + (Math.random() - 0.48) * 18));

    points.push({
      time: d.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      cpu: Math.round(cpu),
      memory: Math.round(memory),
      diskMBs: Number(disk.toFixed(1)),
      networkMbps: Number(net.toFixed(1)),
    });
  }
  return points;
}

export function formatTime12(time24: string): string {
  const [hStr, mStr] = time24.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return '02:55 PM';
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(hour12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatStorageMB(mb: number): string {
  if (mb >= 1024) {
    return `${(mb / 1024).toFixed(2)} GB`;
  }
  return `${mb >= 10 ? Math.round(mb) : Number(mb.toFixed(1))} MB`;
}

export function usePerformanceStore() {
  // Diagnostic state
  const [scanPhase, setScanPhase] = useState<ScanPhase>('idle');
  const [modules, setModules] = useState<DiagnosticModule[]>(() =>
    window.corepulseDesktop ? buildEmptyModules() : cloneModules()
  );
  const [scanProgress, setScanProgress] = useState(0);
  const [scannedModulesCount, setScannedModulesCount] = useState(0);
  const [currentScanLabel, setCurrentScanLabel] = useState('');
  const [filesScanned, setFilesScanned] = useState(0);
  const [fixProgress, setFixProgress] = useState(0);
  const [currentFixLabel, setCurrentFixLabel] = useState('');
  const [lastResolvedSummary, setLastResolvedSummary] = useState({
    fixedCount: 0,
    reclaimedMB: 0,
  });

  // Persisted schedule and history
  const [schedule, setSchedule] = useState<ScanSchedule>(() =>
    readStorage(STORAGE_KEYS.schedule, INITIAL_SCHEDULE)
  );
  const [scanHistory, setScanHistory] = useState<ScanHistoryEntry[]>(() =>
    readStorage(STORAGE_KEYS.history, [])
  );

  // Smart Utility state
  const [startupApps, setStartupApps] = useState<StartupApp[]>(() =>
    readStorage(STORAGE_KEYS.startup, INITIAL_STARTUP_APPS)
  );
  const [diskTotalGB, setDiskTotalGB] = useState<number>(TOTAL_DISK_GB);
  const [diskCategories, setDiskCategories] = useState<DiskCategory[]>(() =>
    readStorage(STORAGE_KEYS.disk, INITIAL_DISK_CATEGORIES)
  );

  // Live Monitor state
  const [telemetry, setTelemetry] = useState<TelemetryPoint[]>(() =>
    buildInitialTelemetry()
  );
  const [hardwareSpec, setHardwareSpec] = useState({
    cpuSummary: '12-Core Processor · 3.85 GHz base',
    totalMemGB: 16.0,
    hostname: 'Windows PC',
  });
  const [processes, setProcesses] = useState<ActiveProcess[]>(INITIAL_PROCESSES);
  const [monitorPaused, setMonitorPaused] = useState(false);

  // UI Overlays & Toast
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [aboutModalOpen, setAboutModalOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const scanTimerRef = useRef<number | null>(null);
  const fixTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const scanCancelledRef = useRef(false);

  const pushToast = useCallback(
    (text: string, tone: ToastMessage['tone'] = 'info') => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({ id: String(Date.now()), text, tone });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 4200);
    },
    []
  );

  const refreshNativeDisk = useCallback(async () => {
    if (!window.corepulseDesktop) return;
    try {
      const info = await window.corepulseDesktop.getDiskInfo();
      if (info && info.totalGB > 0) {
        setDiskTotalGB(info.totalGB);
        setDiskCategories(mapNativeDiskToCategories(info));
      }
    } catch {
      // Ignore native disk read error
    }
  }, []);

  const refreshNativeStartup = useCallback(async () => {
    if (!window.corepulseDesktop) return;
    try {
      const entries = await window.corepulseDesktop.getStartupApps();
      if (Array.isArray(entries)) {
        setStartupApps(
          entries.map((e) => ({
            id: e.id,
            name: e.name,
            publisher: e.publisher,
            category: e.category,
            impact: e.impact,
            delaySeconds: e.delaySeconds,
            enabled: e.enabled,
          }))
        );
      }
    } catch {
      // Ignore native startup read error
    }
  }, []);

  // Load real Windows Startup & Disk info on launch inside .exe
  useEffect(() => {
    if (!window.corepulseDesktop) return;
    refreshNativeStartup();
    refreshNativeDisk();
  }, [refreshNativeDisk, refreshNativeStartup]);

  // Sync persisted state to localStorage (only persist mock utility data in web mode)
  useEffect(() => {
    writeStorage(STORAGE_KEYS.schedule, schedule);
  }, [schedule]);

  useEffect(() => {
    writeStorage(STORAGE_KEYS.history, scanHistory);
  }, [scanHistory]);

  useEffect(() => {
    if (!window.corepulseDesktop) {
      writeStorage(STORAGE_KEYS.startup, startupApps);
    }
  }, [startupApps]);

  useEffect(() => {
    if (!window.corepulseDesktop) {
      writeStorage(STORAGE_KEYS.disk, diskCategories);
    }
  }, [diskCategories]);

  // Cleanup active scan/fix timers on unmount
  useEffect(() => {
    return () => {
      if (scanTimerRef.current) window.clearInterval(scanTimerRef.current);
      if (fixTimerRef.current) window.clearInterval(fixTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Live telemetry ticker
  useEffect(() => {
    if (monitorPaused) return;

    const intervalId = window.setInterval(() => {
      if (window.corepulseDesktop) {
        window.corepulseDesktop
          .getTelemetry()
          .then((sample) => {
            const nowLabel = new Date().toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });
            setTelemetry((prev) => [
              ...prev.slice(1),
              {
                time: nowLabel,
                cpu: sample.cpu,
                memory: sample.memory,
                diskMBs: sample.diskMBs ?? 0,
                networkMbps: sample.networkMbps ?? 0,
              },
            ]);
            setHardwareSpec({
              cpuSummary: `${sample.cpuCores}-Thread · ${sample.cpuModel}`,
              totalMemGB: sample.totalMemGB || 16.0,
              hostname: sample.hostname || 'Windows PC',
            });
            if (sample.topProcesses && sample.topProcesses.length > 0) {
              setProcesses(
                sample.topProcesses.map((p) => {
                  const lower = (p.Name || '').toLowerCase();
                  const isProtected =
                    p.Id <= 4 || PROTECTED_WIN_PROCS.has(lower);
                  return {
                    id: `pid-${p.Id}`,
                    name: p.Name,
                    category: isProtected ? 'System' : 'App',
                    cpuPercent: Number(Math.min(99.9, p.Cpu % 100).toFixed(1)),
                    memoryMB: p.MemMB,
                    diskMBs: 0.4,
                    canEndTask: !isProtected,
                  };
                })
              );
            }
          })
          .catch(() => {
            // Fall back silently if native telemetry call fails
          });
        return;
      }

      setProcesses((prev) =>
        prev.map((proc) => ({
          ...proc,
          cpuPercent: Number(
            Math.max(
              0.2,
              Math.min(35, proc.cpuPercent + (Math.random() - 0.5) * 1.6)
            ).toFixed(1)
          ),
          diskMBs: Number(
            Math.max(
              0.0,
              Math.min(18, proc.diskMBs + (Math.random() - 0.5) * 0.7)
            ).toFixed(1)
          ),
        }))
      );

      setTelemetry((prev) => {
        const last = prev[prev.length - 1];
        const activeLoadBias = processes.length * 1.4;
        const nextCpu = Math.round(
          Math.max(
            6,
            Math.min(88, last.cpu * 0.65 + (activeLoadBias + Math.random() * 24) * 0.35)
          )
        );
        const totalProcMemGB =
          processes.reduce((sum, p) => sum + p.memoryMB, 0) / 1024;
        const baseMemPercent = Math.min(78, Math.round(32 + totalProcMemGB * 6.2));
        const nextMem = Math.round(
          Math.max(
            30,
            Math.min(89, baseMemPercent + (Math.random() - 0.5) * 3)
          )
        );
        const nextDisk = Number(
          Math.max(
            1.2,
            Math.min(92, last.diskMBs * 0.55 + Math.random() * 28 * 0.45)
          ).toFixed(1)
        );
        const nextNet = Number(
          Math.max(
            0.8,
            Math.min(135, last.networkMbps * 0.6 + Math.random() * 44 * 0.4)
          ).toFixed(1)
        );

        const nowLabel = new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });

        return [
          ...prev.slice(1),
          {
            time: nowLabel,
            cpu: nextCpu,
            memory: nextMem,
            diskMBs: nextDisk,
            networkMbps: nextNet,
          },
        ];
      });
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [monitorPaused, processes]);

  // Derived diagnostic aggregates
  const stats = useMemo(() => {
    let totalUnresolved = 0;
    let totalSelected = 0;
    let reclaimableMB = 0;
    const byCategory = {
      tuneup: 0,
      internet: 0,
      security: 0,
    };

    for (const mod of modules) {
      for (const f of mod.findings) {
        if (!f.resolved) {
          totalUnresolved += 1;
          byCategory[mod.categoryId] += 1;
          if (f.selected) {
            totalSelected += 1;
            reclaimableMB += f.sizeMB ?? 0;
          }
        }
      }
    }

    return {
      totalUnresolved,
      totalSelected,
      reclaimableMB,
      byCategory,
    };
  }, [modules]);

  // Start diagnostic scan (REAL awaited scan in Windows .exe, simulated in browser preview)
  const startScan = useCallback(() => {
    if (scanTimerRef.current) window.clearInterval(scanTimerRef.current);
    if (fixTimerRef.current) window.clearInterval(fixTimerRef.current);
    scanCancelledRef.current = false;

    if (window.corepulseDesktop) {
      const baseModules = buildEmptyModules();
      setModules(baseModules);
      setScanPhase('scanning');
      setScanProgress(6);
      setScannedModulesCount(0);
      setFilesScanned(0);
      setCurrentScanLabel(baseModules[0].title);

      let visualStep = 0;
      scanTimerRef.current = window.setInterval(() => {
        visualStep = Math.min(baseModules.length - 1, visualStep + 1);
        setScannedModulesCount(visualStep);
        setCurrentScanLabel(baseModules[visualStep].title);
        setScanProgress((prev) => Math.min(92, prev + 7));
        setFilesScanned((prev) => prev + 180);
      }, 240);

      window.corepulseDesktop
        .scanSystem()
        .then((nativeReport) => {
          if (scanTimerRef.current) {
            window.clearInterval(scanTimerRef.current);
            scanTimerRef.current = null;
          }
          if (scanCancelledRef.current) return;

          const realModules: DiagnosticModule[] = INITIAL_DIAGNOSTIC_MODULES.map(
            (mod) => ({
              ...mod,
              findings: nativeReport.findingsByModule[mod.id] ?? [],
            })
          );

          setModules(realModules);
          setScanProgress(100);
          setScannedModulesCount(realModules.length);
          setFilesScanned(Math.max(1, nativeReport.filesInspected));

          const foundCount = realModules.reduce(
            (acc, m) => acc + m.findings.length,
            0
          );
          const foundMB = realModules.reduce(
            (acc, m) =>
              acc + m.findings.reduce((s, f) => s + (f.sizeMB ?? 0), 0),
            0
          );

          const entry: ScanHistoryEntry = {
            id: `scan-${Date.now()}`,
            timestamp: new Date().toLocaleString([], {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            }),
            trigger: 'Manual scan',
            issuesFound: foundCount,
            issuesFixed: 0,
            reclaimedMB: foundMB,
            status: foundCount > 0 ? 'Attention needed' : 'Resolved',
          };
          setScanHistory((prev) => [entry, ...prev].slice(0, 20));

          if (foundCount === 0) {
            setScanPhase('healthy');
            pushToast(
              `Scan complete on ${nativeReport.hostname} — no issues found.`,
              'success'
            );
          } else {
            setScanPhase('results');
            pushToast(
              `Scan complete on ${nativeReport.hostname} — ${foundCount} real ${
                foundCount === 1 ? 'item' : 'items'
              } found.`,
              'info'
            );
          }
          refreshNativeDisk();
        })
        .catch(() => {
          if (scanTimerRef.current) {
            window.clearInterval(scanTimerRef.current);
            scanTimerRef.current = null;
          }
          setScanPhase('idle');
          pushToast('Could not complete Windows scan. Please try again.', 'warning');
        });
      return;
    }

    // Browser preview mode simulation
    const freshModules = cloneModules();
    setModules(freshModules);
    setScanPhase('scanning');
    setScanProgress(0);
    setScannedModulesCount(0);
    setFilesScanned(0);
    setCurrentScanLabel(freshModules[0].title);

    const totalSteps = freshModules.length;
    let step = 0;

    scanTimerRef.current = window.setInterval(() => {
      step += 1;
      const pct = Math.min(100, Math.round((step / totalSteps) * 100));
      setScanProgress(pct);
      setScannedModulesCount(step);
      setFilesScanned((prev) => prev + Math.floor(840 + Math.random() * 620));

      if (step < totalSteps) {
        setCurrentScanLabel(freshModules[step].title);
      } else {
        if (scanTimerRef.current) window.clearInterval(scanTimerRef.current);
        scanTimerRef.current = null;
        setScanPhase('results');

        const foundCount = freshModules.reduce(
          (acc, m) => acc + m.findings.length,
          0
        );
        const foundMB = freshModules.reduce(
          (acc, m) =>
            acc + m.findings.reduce((s, f) => s + (f.sizeMB ?? 0), 0),
          0
        );

        const entry: ScanHistoryEntry = {
          id: `scan-${Date.now()}`,
          timestamp: new Date().toLocaleString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }),
          trigger: 'Manual scan',
          issuesFound: foundCount,
          issuesFixed: 0,
          reclaimedMB: foundMB,
          status: foundCount > 0 ? 'Attention needed' : 'Resolved',
        };
        setScanHistory((prev) => [entry, ...prev].slice(0, 20));
        pushToast(
          `Scan complete — ${foundCount} optimization items ready to review.`,
          'info'
        );
      }
    }, 220);
  }, [pushToast, refreshNativeDisk]);

  const cancelScan = useCallback(() => {
    scanCancelledRef.current = true;
    if (scanTimerRef.current) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    setScanPhase('idle');
    setScanProgress(0);
    pushToast('Diagnostic scan canceled.', 'info');
  }, [pushToast]);

  const toggleFindingSelection = useCallback(
    (moduleId: string, findingId: string) => {
      setModules((prev) =>
        prev.map((mod) =>
          mod.id !== moduleId
            ? mod
            : {
                ...mod,
                findings: mod.findings.map((f) =>
                  f.id === findingId ? { ...f, selected: !f.selected } : f
                ),
              }
        )
      );
    },
    []
  );

  // Repair selected or targeted findings (REAL awaited execution in Windows .exe)
  const runRepair = useCallback(
    (targetFindingIds?: string[]) => {
      const idsToFix: string[] = [];
      const labelsToFix: string[] = [];
      let expectedMB = 0;

      for (const mod of modules) {
        for (const f of mod.findings) {
          if (f.resolved) continue;
          const matchesTarget = targetFindingIds
            ? targetFindingIds.includes(f.id)
            : f.selected;
          if (matchesTarget) {
            idsToFix.push(f.id);
            labelsToFix.push(f.label);
            expectedMB += f.sizeMB ?? 0;
          }
        }
      }

      if (idsToFix.length === 0) {
        pushToast('Select at least one issue to repair.', 'warning');
        return;
      }

      if (fixTimerRef.current) window.clearInterval(fixTimerRef.current);
      setScanPhase('fixing');
      setFixProgress(15);
      setCurrentFixLabel(labelsToFix[0]);

      if (window.corepulseDesktop) {
        let labelIdx = 0;
        fixTimerRef.current = window.setInterval(() => {
          labelIdx = Math.min(labelsToFix.length - 1, labelIdx + 1);
          setCurrentFixLabel(labelsToFix[labelIdx]);
          setFixProgress((prev) => Math.min(90, prev + 12));
        }, 250);

        window.corepulseDesktop
          .applyRepair(idsToFix)
          .then((result) => {
            if (fixTimerRef.current) {
              window.clearInterval(fixTimerRef.current);
              fixTimerRef.current = null;
            }
            setFixProgress(100);

            const fixedSet = new Set(result.fixedIds);
            let remainingUnresolved = 0;
            for (const mod of modules) {
              for (const f of mod.findings) {
                if (!f.resolved && !fixedSet.has(f.id)) {
                  remainingUnresolved += 1;
                }
              }
            }

            setModules((prev) =>
              prev.map((mod) => ({
                ...mod,
                findings: mod.findings.map((f) => {
                  const resolvedNow = f.resolved || fixedSet.has(f.id);
                  return {
                    ...f,
                    resolved: resolvedNow,
                    selected: resolvedNow ? false : f.selected,
                  };
                }),
              }))
            );

            setLastResolvedSummary((prev) => ({
              fixedCount: prev.fixedCount + fixedSet.size,
              reclaimedMB: prev.reclaimedMB + result.reclaimedMB,
            }));

            const repairEntry: ScanHistoryEntry = {
              id: `fix-${Date.now()}`,
              timestamp: new Date().toLocaleString([], {
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              }),
              trigger: 'Quick repair',
              issuesFound: idsToFix.length,
              issuesFixed: fixedSet.size,
              reclaimedMB: result.reclaimedMB,
              status: remainingUnresolved === 0 ? 'Resolved' : 'Attention needed',
            };
            setScanHistory((prev) => [repairEntry, ...prev].slice(0, 20));

            setScanPhase(remainingUnresolved === 0 ? 'healthy' : 'results');

            const lockedNote =
              result.lockedFiles > 0
                ? ` (${result.lockedFiles} in-use files skipped safely)`
                : '';
            if (fixedSet.size === 0) {
              pushToast(
                'Selected items require manual Windows action or Administrator rights.',
                'warning'
              );
            } else if (result.reclaimedMB > 0) {
              pushToast(
                `Fixed ${fixedSet.size} items and freed ${formatStorageMB(
                  result.reclaimedMB
                )}${lockedNote}.`,
                'success'
              );
            } else {
              pushToast(
                `Fixed ${fixedSet.size} ${
                  fixedSet.size === 1 ? 'item' : 'items'
                }${lockedNote}.`,
                'success'
              );
            }

            refreshNativeDisk();
          })
          .catch(() => {
            if (fixTimerRef.current) {
              window.clearInterval(fixTimerRef.current);
              fixTimerRef.current = null;
            }
            setScanPhase('results');
            pushToast('Repair failed to execute. Try running as Administrator.', 'warning');
          });
        return;
      }

      // Browser preview repair simulation
      const idsSet = new Set(idsToFix);
      let idx = 0;
      const total = labelsToFix.length;

      fixTimerRef.current = window.setInterval(() => {
        idx += 1;
        setFixProgress(Math.min(100, Math.round((idx / total) * 100)));
        if (idx < total) {
          setCurrentFixLabel(labelsToFix[idx]);
        } else {
          if (fixTimerRef.current) window.clearInterval(fixTimerRef.current);
          fixTimerRef.current = null;

          let remainingUnresolved = 0;
          for (const mod of modules) {
            for (const f of mod.findings) {
              if (!f.resolved && !idsSet.has(f.id)) {
                remainingUnresolved += 1;
              }
            }
          }

          setModules((prev) =>
            prev.map((mod) => ({
              ...mod,
              findings: mod.findings.map((f) => {
                const resolvedNow = f.resolved || idsSet.has(f.id);
                return {
                  ...f,
                  resolved: resolvedNow,
                  selected: resolvedNow ? false : f.selected,
                };
              }),
            }))
          );

          setLastResolvedSummary((prev) => ({
            fixedCount: prev.fixedCount + idsSet.size,
            reclaimedMB: prev.reclaimedMB + expectedMB,
          }));

          const repairEntry: ScanHistoryEntry = {
            id: `fix-${Date.now()}`,
            timestamp: new Date().toLocaleString([], {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            }),
            trigger: 'Quick repair',
            issuesFound: idsSet.size,
            issuesFixed: idsSet.size,
            reclaimedMB: expectedMB,
            status: 'Resolved',
          };
          setScanHistory((prev) => [repairEntry, ...prev].slice(0, 20));

          setScanPhase(remainingUnresolved === 0 ? 'healthy' : 'results');
          pushToast(
            expectedMB > 0
              ? `Fixed ${idsSet.size} issues and reclaimed ${formatStorageMB(expectedMB)}.`
              : `Successfully resolved ${idsSet.size} system issues.`,
            'success'
          );
        }
      }, 150);
    },
    [modules, pushToast, refreshNativeDisk]
  );

  // Schedule actions
  const updateSchedule = useCallback(
    (patch: Partial<ScanSchedule>) => {
      setSchedule((prev) => {
        const next = { ...prev, ...patch };
        if (window.corepulseDesktop) {
          window.corepulseDesktop.setSchedule(next).catch(() => {
            // Ignore scheduler errors if running without Task Scheduler rights
          });
        }
        return next;
      });
      pushToast('Scan schedule saved.', 'success');
    },
    [pushToast]
  );

  const clearHistory = useCallback(() => {
    setScanHistory([]);
    pushToast('Scan history cleared.', 'info');
  }, [pushToast]);

  // Smart Utility: Startup Manager
  const toggleStartupApp = useCallback(
    (appId: string) => {
      const target = startupApps.find((a) => a.id === appId);
      if (!target) return;
      const nextEnabled = !target.enabled;

      if (window.corepulseDesktop) {
        window.corepulseDesktop
          .toggleStartupApp({ name: target.name, enable: nextEnabled })
          .then((res) => {
            if (res.ok) {
              setStartupApps((prev) =>
                prev.map((a) =>
                  a.id === appId ? { ...a, enabled: nextEnabled } : a
                )
              );
              pushToast(
                `${target.name} ${
                  nextEnabled ? 'enabled' : 'disabled'
                } in Windows startup registry.`,
                'success'
              );
            } else {
              pushToast(
                `Could not modify startup entry for ${target.name}.`,
                'warning'
              );
            }
          })
          .catch(() => {
            pushToast(
              `Could not modify startup entry for ${target.name}.`,
              'warning'
            );
          });
        return;
      }

      setStartupApps((prev) =>
        prev.map((app) =>
          app.id === appId ? { ...app, enabled: nextEnabled } : app
        )
      );
      pushToast(
        `${target.name} ${nextEnabled ? 'enabled' : 'disabled'} at Windows startup.`,
        'info'
      );
    },
    [pushToast, startupApps]
  );

  // Smart Utility: Disk Analyzer
  const cleanDiskFolder = useCallback(
    (categoryId: string, folderId: string) => {
      if (window.corepulseDesktop) {
        window.corepulseDesktop
          .cleanDiskTarget(folderId)
          .then((res) => {
            refreshNativeDisk();
            pushToast(
              res.freedMB > 0
                ? `Cleaned folder — freed ${formatStorageMB(res.freedMB)} on Drive C:\\.`
                : 'Folder cleaned (in-use files skipped safely).',
              'success'
            );
          })
          .catch(() => {
            pushToast('Could not clean folder. Some files may be locked.', 'warning');
          });
        return;
      }

      let cleanedName = '';
      let freedGB = 0;

      setDiskCategories((prev) =>
        prev.map((cat) => {
          if (cat.id !== categoryId) return cat;
          const updatedFolders = cat.folders.map((folder) => {
            if (folder.id !== folderId || !folder.cleanable || folder.cleaned) {
              return folder;
            }
            cleanedName = folder.name;
            freedGB = folder.sizeGB;
            return { ...folder, sizeGB: 0, cleaned: true };
          });
          const newSize = Number(
            updatedFolders.reduce((sum, f) => sum + f.sizeGB, 0).toFixed(1)
          );
          return { ...cat, folders: updatedFolders, sizeGB: newSize };
        })
      );

      if (freedGB > 0) {
        pushToast(
          `Cleaned ${cleanedName} — freed ${freedGB.toFixed(1)} GB on Drive C:\\.`,
          'success'
        );
      }
    },
    [pushToast, refreshNativeDisk]
  );

  const cleanAllTempDisk = useCallback(() => {
    if (window.corepulseDesktop) {
      window.corepulseDesktop
        .cleanDiskTarget('all')
        .then((res) => {
          refreshNativeDisk();
          pushToast(
            res.freedMB > 0
              ? `Temporary storage cleaned — freed ${formatStorageMB(res.freedMB)}.`
              : 'Temporary caches and Recycle Bin cleaned.',
            'success'
          );
        })
        .catch(() => {
          pushToast('Could not clean temporary storage.', 'warning');
        });
      return;
    }

    let freedGB = 0;
    setDiskCategories((prev) =>
      prev.map((cat) => {
        if (!cat.cleanable) return cat;
        const updatedFolders = cat.folders.map((f) => {
          if (f.cleanable && !f.cleaned) {
            freedGB += f.sizeGB;
            return { ...f, sizeGB: 0, cleaned: true };
          }
          return f;
        });
        return {
          ...cat,
          folders: updatedFolders,
          sizeGB: Number(
            updatedFolders.reduce((sum, f) => sum + f.sizeGB, 0).toFixed(1)
          ),
        };
      })
    );
    if (freedGB > 0) {
      pushToast(
        `Temporary storage cleaned — ${freedGB.toFixed(1)} GB reclaimed.`,
        'success'
      );
    }
  }, [pushToast, refreshNativeDisk]);

  const diskSummary = useMemo(() => {
    const usedGB = Number(
      diskCategories.reduce((sum, c) => sum + c.sizeGB, 0).toFixed(1)
    );
    const freeGB = Number(Math.max(0, diskTotalGB - usedGB).toFixed(1));
    const cleanableGB = Number(
      diskCategories
        .filter((c) => c.cleanable)
        .reduce((sum, c) => sum + c.sizeGB, 0)
        .toFixed(1)
    );
    return { totalGB: diskTotalGB, usedGB, freeGB, cleanableGB };
  }, [diskCategories, diskTotalGB]);

  // Smart Utility: Live Monitor
  const endProcess = useCallback(
    (processId: string) => {
      const target = processes.find((p) => p.id === processId);
      if (!target || !target.canEndTask) return;

      if (window.corepulseDesktop && processId.startsWith('pid-')) {
        const pid = Number.parseInt(processId.replace('pid-', ''), 10);
        window.corepulseDesktop
          .endProcess({ pid, name: target.name })
          .then((res) => {
            if (res.ok) {
              setProcesses((prev) => prev.filter((p) => p.id !== processId));
              pushToast(
                `Ended ${target.name} (${target.memoryMB} MB freed).`,
                'success'
              );
            } else {
              pushToast(
                res.error || `Could not terminate ${target.name}.`,
                'warning'
              );
            }
          })
          .catch(() => {
            pushToast(`Could not terminate ${target.name}.`, 'warning');
          });
        return;
      }

      setProcesses((prev) => prev.filter((p) => p.id !== processId));
      pushToast(`Ended ${target.name} (${target.memoryMB} MB freed).`, 'info');
    },
    [processes, pushToast]
  );

  return {
    // Diagnostic
    scanPhase,
    modules,
    scanProgress,
    scannedModulesCount,
    currentScanLabel,
    filesScanned,
    fixProgress,
    currentFixLabel,
    lastResolvedSummary,
    stats,
    startScan,
    cancelScan,
    toggleFindingSelection,
    runRepair,

    // Schedule & History
    schedule,
    updateSchedule,
    scanHistory,
    clearHistory,

    // Smart Utility
    startupApps,
    toggleStartupApp,
    diskCategories,
    diskSummary,
    cleanDiskFolder,
    cleanAllTempDisk,
    telemetry,
    hardwareSpec,
    processes,
    monitorPaused,
    setMonitorPaused,
    endProcess,

    // Overlays
    historyDrawerOpen,
    setHistoryDrawerOpen,
    aboutModalOpen,
    setAboutModalOpen,
    toast,
    setToast,
  };
}
