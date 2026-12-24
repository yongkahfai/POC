import {
  DiagnosticFinding,
  ModuleCheckStatus,
  OptimizationLevers,
  PerformanceProfileId,
  ProfileLeverStepResult,
  ProfileSystemState,
  ScanSchedule,
  ScheduledScanHistoryEntry,
  StartupApp,
  TrayPreferences,
  WorkspaceSection,
} from './performance';

export interface DesktopProfileWorkspaceState {
  ok: boolean;
  currentState: ProfileSystemState;
  activeProfileId: PerformanceProfileId | null;
  customLevers: Record<PerformanceProfileId, OptimizationLevers>;
  baseline: ProfileSystemState | null;
  trayPrefs: TrayPreferences;
}

export interface DesktopProfileApplyResult {
  ok: boolean;
  busy?: boolean;
  status: 'applied' | 'partial' | 'failed' | 'noop';
  profileId: PerformanceProfileId | null;
  profileTitle?: string;
  appliedCount?: number;
  failedCount?: number;
  skippedCount?: number;
  steps: ProfileLeverStepResult[];
  currentState?: ProfileSystemState;
  baseline?: ProfileSystemState | null;
  activeProfileId?: PerformanceProfileId | null;
  customLevers?: Record<PerformanceProfileId, OptimizationLevers>;
  source?: 'ui' | 'tray';
  error?: string | null;
}

export interface DesktopBaselineRestoreResult {
  ok: boolean;
  busy?: boolean;
  status: 'applied' | 'partial' | 'failed' | 'noop';
  appliedCount?: number;
  failedCount?: number;
  skippedCount?: number;
  steps: ProfileLeverStepResult[];
  currentState?: ProfileSystemState;
  baseline?: ProfileSystemState | null;
  activeProfileId?: PerformanceProfileId | null;
  source?: 'ui' | 'tray';
  error?: string | null;
}

export type DesktopProfileStateChangedEvent =
  | {
      source: 'ui' | 'tray';
      kind: 'profile-applied';
      result: DesktopProfileApplyResult;
    }
  | {
      source: 'ui' | 'tray';
      kind: 'baseline-restored';
      result: DesktopBaselineRestoreResult;
    }
  | {
      source: 'ui' | 'tray';
      kind: 'dns-flushed';
      result: { ok: boolean; error?: string | null; source?: 'ui' | 'tray' };
    }
  | {
      source: 'ui' | 'tray';
      kind: 'tray-prefs';
      trayPrefs: TrayPreferences;
    };

export interface DesktopTrayNavigateEvent {
  section: WorkspaceSection;
  triggerScan?: boolean;
}

export interface DesktopScanResult {
  ok: boolean;
  busy?: boolean;
  cancelled?: boolean;
  error?: string;
  scanId?: number;
  platform?: string;
  hostname?: string;
  filesInspected?: number;
  findingsByModule?: Record<string, DiagnosticFinding[]>;
  moduleStatuses?: Record<string, ModuleCheckStatus>;
  moduleNotes?: Record<string, string>;
}

export interface DesktopRepairPayload {
  findingIds: string[];
  scanId?: number | null;
}

export interface DesktopRepairResult {
  ok: boolean;
  busy?: boolean;
  error?: string;
  fixedIds: string[];
  skippedIds: string[];
  partialResults?: Record<string, { removed: number; skipped: number }>;
  reclaimedMB: number;
  removedFiles: number;
  lockedFiles: number;
  removedRunKeys?: Array<{
    name: string;
    command: string;
    resolvedPath?: string;
  }>;
}

export interface DesktopDiskInfo {
  usedGB: number;
  freeGB: number;
  totalGB: number;
  recycleBytes?: number;
  recycleCount?: number;
  recycleGB: number;
  userTempGB: number;
  crashGB: number;
  browserGB: number;
  tempCapHit?: boolean;
  browserCapHit?: boolean;
}

export interface DesktopTelemetrySample {
  sampleSeq: number;
  hostname: string;
  cpuModel: string;
  cpuCores: number;
  cpu: number | null;
  memory: number;
  totalMemGB: number;
  diskMBs: number;
  networkMbps: number;
  topProcesses: Array<{
    Name: string;
    Id: number;
    MemMB: number;
    CpuPercent: number | null;
    protected: boolean;
  }>;
}

export interface DesktopBatteryHealth {
  hasBattery: boolean;
  chargePercent?: number;
  statusCode?: number;
  estimatedRunTimeMin?: number;
  name?: string;
  designCapacityMWh?: number;
  fullChargeCapacityMWh?: number;
  cycleCount?: number;
  dischargeRateMW?: number;
  charging?: boolean;
  powerOnline?: boolean;
}

export interface DesktopLargeFilesResult {
  scannedCount: number;
  files: Array<{
    id: string;
    name: string;
    path: string;
    folder: string;
    extension: string;
    sizeMB: number;
    modifiedAt: string;
  }>;
}

export interface CorePulseDesktopBridge {
  isDesktop: boolean;
  platform: string;
  getPrivilegeStatus: () => Promise<{ isAdmin: boolean; platform: string }>;
  relaunchAsAdmin: () => Promise<{ ok: boolean; error?: string | null }>;
  scanSystem: () => Promise<DesktopScanResult>;
  cancelScan: (scanId?: number | null) => Promise<{ ok: boolean; cancelledScanId?: number }>;
  applyRepair: (payload: DesktopRepairPayload) => Promise<DesktopRepairResult>;
  getStartupApps: () => Promise<StartupApp[] | null>;
  toggleStartupApp: (payload: {
    name: string;
    enable: boolean;
  }) => Promise<{ ok: boolean; enabled?: boolean; error?: string }>;
  restoreRunKey: (payload: {
    name: string;
    command: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  getDiskInfo: () => Promise<DesktopDiskInfo | null>;
  cleanDiskTarget: (targetId: string) => Promise<{
    ok: boolean;
    partial?: boolean;
    error?: string | null;
    freedGB: number;
    freedMB: number;
    removedFiles: number;
    skippedFiles: number;
  }>;
  getTelemetry: () => Promise<DesktopTelemetrySample>;
  endProcess: (payload: {
    pid: number;
    name: string;
    force?: boolean;
  }) => Promise<{ ok: boolean; graceful?: boolean; error?: string | null }>;
  getSchedule: () => Promise<{
    ok: boolean;
    exists: boolean;
    schedule: ScanSchedule | null;
  }>;
  getScheduledHistory: () => Promise<ScheduledScanHistoryEntry[]>;
  setSchedule: (schedule: ScanSchedule) => Promise<{
    ok: boolean;
    removed?: boolean;
    error?: string;
  }>;
  getBatteryHealth: () => Promise<DesktopBatteryHealth | null>;
  getPowerProfile: () => Promise<{
    ok: boolean;
    activeGuid: string | null;
    profileId: 'gaming-boost' | 'balanced' | 'silent-battery' | null;
    label: string;
    error?: string;
  }>;
  applyPowerProfile: (profileId: 'gaming-boost' | 'balanced' | 'silent-battery') => Promise<{
    ok: boolean;
    profileId: string | null;
    dnsFlushed?: boolean;
    error?: string | null;
  }>;
  getProfileWorkspaceState: () => Promise<DesktopProfileWorkspaceState>;
  applyOptimizationProfile: (payload: {
    profileId: PerformanceProfileId;
    levers?: OptimizationLevers;
  }) => Promise<DesktopProfileApplyResult>;
  restoreProfileBaseline: () => Promise<DesktopBaselineRestoreResult>;
  saveProfileLevers: (payload: {
    profileId: PerformanceProfileId;
    levers: OptimizationLevers;
  }) => Promise<{
    ok: boolean;
    profileId?: PerformanceProfileId;
    levers?: OptimizationLevers;
    customLevers?: Record<PerformanceProfileId, OptimizationLevers>;
    error?: string;
  }>;
  resetProfileLevers: (payload: {
    profileId: PerformanceProfileId;
  }) => Promise<{
    ok: boolean;
    profileId?: PerformanceProfileId;
    levers?: OptimizationLevers;
    customLevers?: Record<PerformanceProfileId, OptimizationLevers>;
    error?: string;
  }>;
  setTrayPrefs: (payload: {
    minimizeToTrayOnClose: boolean;
  }) => Promise<{ ok: boolean; trayPrefs: TrayPreferences }>;
  minimizeToTray: () => Promise<{ ok: boolean }>;
  flushDns: () => Promise<{ ok: boolean; error?: string | null }>;
  onProfileStateChanged: (listener: (event: DesktopProfileStateChangedEvent) => void) => () => void;
  onTrayNavigate: (listener: (event: DesktopTrayNavigateEvent) => void) => () => void;
  scanLargeFiles: (minSizeMB?: number) => Promise<DesktopLargeFilesResult>;
  trashFile: (filePath: string) => Promise<{
    ok: boolean;
    freedMB?: number;
    error?: string;
  }>;
  showInFolder: (filePath: string) => Promise<{ ok: boolean }>;
}

declare global {
  interface Window {
    corepulseDesktop?: CorePulseDesktopBridge;
  }
}
