import { DiagnosticFinding } from './performance';

export interface NativeScanReport {
  platform: string;
  hostname: string;
  filesInspected: number;
  findingsByModule: Record<string, DiagnosticFinding[]>;
}

export interface NativeRepairResult {
  ok: boolean;
  fixedIds: string[];
  skippedIds: string[];
  reclaimedMB: number;
  removedFiles: number;
  lockedFiles: number;
}

export interface NativeStartupEntry {
  id: string;
  name: string;
  command: string;
  publisher: string;
  category: string;
  impact: 'High' | 'Medium' | 'Low';
  delaySeconds: number;
  enabled: boolean;
}

export interface NativeDiskInfo {
  usedGB: number;
  freeGB: number;
  totalGB: number;
  recycleGB: number;
  userTempGB: number;
  crashGB: number;
  browserGB: number;
}

export interface NativeTelemetrySample {
  hostname: string;
  cpuModel: string;
  cpuCores: number;
  cpu: number;
  memory: number;
  totalMemGB: number;
  diskMBs: number;
  networkMbps: number;
  topProcesses: Array<{
    Name: string;
    Id: number;
    MemMB: number;
    Cpu: number;
  }>;
}

export interface CorePulseDesktopAPI {
  isDesktop: boolean;
  platform: string;
  scanSystem: () => Promise<NativeScanReport>;
  applyRepair: (findingIds: string[]) => Promise<NativeRepairResult>;
  getStartupApps: () => Promise<NativeStartupEntry[] | null>;
  toggleStartupApp: (payload: {
    name: string;
    enable: boolean;
  }) => Promise<{ ok: boolean }>;
  getDiskInfo: () => Promise<NativeDiskInfo | null>;
  cleanDiskTarget: (
    targetId: string
  ) => Promise<{ ok: boolean; freedGB: number; freedMB: number }>;
  getTelemetry: () => Promise<NativeTelemetrySample>;
  endProcess: (payload: {
    pid: number;
    name: string;
  }) => Promise<{ ok: boolean; error?: string | null }>;
  setSchedule: (schedule: {
    enabled: boolean;
    frequency: string;
    dayOfWeek: string;
    dayOfMonth: number;
    time24: string;
  }) => Promise<{ ok: boolean; error?: string | null }>;
}

declare global {
  interface Window {
    corepulseDesktop?: CorePulseDesktopAPI;
  }
}
