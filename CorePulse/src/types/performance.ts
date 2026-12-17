export type CategoryId = 'tuneup' | 'internet' | 'security';

export type ScanPhase = 'idle' | 'scanning' | 'results' | 'fixing' | 'healthy';

export type PrimaryTab = 'overview' | 'utility';

export type UtilitySubTab = 'startup' | 'disk' | 'monitor';

export type IssueSeverity = 'high' | 'medium' | 'low';

export interface DiagnosticFinding {
  id: string;
  label: string;
  location: string;
  detail: string;
  sizeMB?: number;
  impactLabel: string;
  severity: IssueSeverity;
  selected: boolean;
  resolved: boolean;
}

export interface DiagnosticModule {
  id: string;
  categoryId: CategoryId;
  title: string;
  subtitle: string;
  explanation: string;
  iconName:
    | 'trash'
    | 'pointer'
    | 'grid'
    | 'alert'
    | 'sliders'
    | 'globe'
    | 'gauge'
    | 'wifi'
    | 'activity'
    | 'shield'
    | 'bug'
    | 'lock'
    | 'fileCheck';
  findings: DiagnosticFinding[];
}

export interface CategoryMeta {
  id: CategoryId;
  title: string;
  headline: string;
  description: string;
}

export type ScheduleFrequency = 'daily' | 'weekly' | 'monthly';

export type Weekday = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';

export interface ScanSchedule {
  enabled: boolean;
  frequency: ScheduleFrequency;
  dayOfWeek: Weekday;
  dayOfMonth: number;
  time24: string; // e.g., "14:55"
  pluggedInOnly: boolean;
}

export interface ScanHistoryEntry {
  id: string;
  timestamp: string;
  trigger: 'Manual scan' | 'Scheduled scan' | 'Quick repair';
  issuesFound: number;
  issuesFixed: number;
  reclaimedMB: number;
  status: 'Resolved' | 'Attention needed';
}

export type StartupImpact = 'High' | 'Medium' | 'Low';

export interface StartupApp {
  id: string;
  name: string;
  publisher: string;
  category: string;
  impact: StartupImpact;
  delaySeconds: number;
  enabled: boolean;
}

export interface DiskFolderItem {
  id: string;
  name: string;
  path: string;
  sizeGB: number;
  cleanable: boolean;
  cleaned: boolean;
}

export interface DiskCategory {
  id: string;
  name: string;
  description: string;
  color: string;
  sizeGB: number;
  cleanable: boolean;
  folders: DiskFolderItem[];
}

export interface TelemetryPoint {
  time: string;
  cpu: number;
  memory: number;
  diskMBs: number;
  networkMbps: number;
}

export interface ActiveProcess {
  id: string;
  name: string;
  category: 'App' | 'Background' | 'System';
  cpuPercent: number;
  memoryMB: number;
  diskMBs: number;
  canEndTask: boolean;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'warning';
}
