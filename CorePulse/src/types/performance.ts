export type ScanPhase = 'idle' | 'scanning' | 'results' | 'fixing' | 'healthy';

export type WorkspaceSection =
  | 'overview'
  | 'profiles'
  | 'battery'
  | 'storage'
  | 'startup'
  | 'monitor';

export type CategoryId = 'performance' | 'internet' | 'protection';

export type ModuleCheckStatus = 'idle' | 'scanned' | 'not-scanned' | 'unavailable';

export type PrivilegeStatus = 'administrator' | 'standard' | 'preview';

export interface DiagnosticFinding {
  id: string;
  label: string;
  location: string;
  detail: string;
  sizeMB?: number;
  impactLabel: string;
  severity: 'low' | 'medium' | 'high';
  selected: boolean;
  resolved: boolean;
  capHit?: boolean;
  partialSummary?: {
    removed: number;
    skipped: number;
  };
}

export interface DiagnosticModule {
  id: string;
  category: CategoryId;
  title: string;
  description: string;
  iconKey: string;
  checkStatus: ModuleCheckStatus;
  statusNote?: string;
  findings: DiagnosticFinding[];
}

export type ScheduleFrequency = 'daily' | 'weekly' | 'monthly';
export type Weekday = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';

export interface ScanSchedule {
  enabled: boolean;
  frequency: ScheduleFrequency;
  dayOfWeek: Weekday;
  dayOfMonth: number;
  time24: string;
  pluggedInOnly: boolean;
}

export interface ScheduledScanHistoryEntry {
  timestamp: string;
  status: 'completed' | 'skipped-on-battery' | 'skipped-power-unknown' | 'failed';
  issuesFound: number;
  filesInspected: number;
  note: string;
}

export interface StartupApp {
  id: string;
  name: string;
  publisher: string;
  category: string;
  impact: 'High' | 'Medium' | 'Low' | null;
  delaySeconds: number | null;
  enabled: boolean;
  command?: string;
}

export interface DiskFolder {
  id: string;
  name: string;
  path: string;
  sizeGB: number;
  cleanable: boolean;
  cleaned?: boolean;
  capHit?: boolean;
}

export interface DiskCategory {
  id: string;
  name: string;
  sizeGB: number;
  color: string;
  description: string;
  folders: DiskFolder[];
}

export interface TelemetryPoint {
  time: string;
  cpu: number | null;
  memory: number;
  diskMBs: number;
  networkMbps: number;
}

export interface ActiveProcess {
  id: string;
  pid?: number;
  name: string;
  category: string;
  cpuPercent: number | null;
  memoryMB: number;
  canEndTask: boolean;
}

export interface ScanHistoryEntry {
  id: string;
  timestamp: string;
  issuesFound: number;
  issuesFixed: number;
  spaceReclaimedMB: number;
  durationSec: number;
  mode: 'Manual' | 'Scheduled';
}

export type PerformanceProfileId = 'gaming' | 'work' | 'battery';

export interface PerformanceProfile {
  id: PerformanceProfileId;
  desktopId: 'gaming-boost' | 'balanced' | 'silent-battery';
  title: string;
  tagline: string;
  windowsPlan: string;
  actions: string[];
}

export interface BatteryHealthReport {
  present: boolean;
  deviceName?: string;
  healthPercent: number | null;
  wearPercent: number | null;
  designCapacityMWh: number | null;
  fullChargeCapacityMWh: number | null;
  cycleCount: number | null;
  chargePercent: number | null;
  status?: string;
  estimatedRuntimeMin?: number | null;
  dischargeRateMW?: number | null;
}

export interface LargeFileItem {
  id: string;
  name: string;
  path: string;
  folderLabel: string;
  sizeMB: number;
  modifiedAt: string;
  extension?: string;
}

export interface UndoLogEntry {
  id: string;
  timestamp: string;
  kind: 'startup-toggle' | 'power-profile' | 'run-key-removed' | 'file-cleanup' | 'large-file-trash';
  title: string;
  detail: string;
  canUndo: boolean;
  undone?: boolean;
  payload?: Record<string, unknown>;
}

export interface ProofMetrics {
  beforeIssues: number | null;
  afterIssues: number | null;
  reclaimedMB: number;
  filesRemoved: number;
  startupDisabledCount: number;
  startupSavedSec: number | null;
}

export interface ToastNotice {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'warning';
}

export interface PendingConfirmation {
  kind: 'repair' | 'disk-clean' | 'end-process';
  title: string;
  description: string;
  details: string[];
  confirmLabel: string;
  destructive?: boolean;
  payload: Record<string, unknown>;
}
