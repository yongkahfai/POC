import {
  DiagnosticFinding,
  ModuleCheckStatus,
  ScanSchedule,
  ScheduledScanHistoryEntry,
  StartupApp,
} from './performance';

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
  }) => Promise<{ ok: boolean; error?: string | null }>;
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
