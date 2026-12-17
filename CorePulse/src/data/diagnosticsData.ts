import {
  ActiveProcess,
  BatteryHealthReport,
  CategoryId,
  DiagnosticModule,
  DiskCategory,
  LargeFileItem,
  PerformanceProfile,
  ScanHistoryEntry,
  ScanSchedule,
  StartupApp,
  TelemetryPoint,
} from '../types/performance';

export const APP_ICON_SRC = new URL(
  '../assets/images/corepulse_app_icon_1797490224351.jpg',
  import.meta.url
).href;

/**
 * All displayed modules now run real local Windows checks (0 unimplemented placeholders).
 */
export const UNSCANNED_MODULE_IDS = new Set<string>();

export const CATEGORY_META: Record<
  CategoryId,
  {
    id: CategoryId;
    title: string;
    subtitle: string;
    accentColor: string;
  }
> = {
  performance: {
    id: 'performance',
    title: 'PC Performance & Maintenance',
    subtitle: 'Temporary files, broken shortcuts, pending updates, event logs, and orphaned HKCU startup keys',
    accentColor: '#38BDF8',
  },
  internet: {
    id: 'internet',
    title: 'Browser Maintenance',
    subtitle: 'Chromium local disk and code caches across Edge, Chrome, and Brave',
    accentColor: '#818CF8',
  },
  protection: {
    id: 'protection',
    title: 'Windows Security Posture',
    subtitle: 'Windows Defender real-time status, virus definition age, and Windows Firewall profiles',
    accentColor: '#34D399',
  },
};

export const INITIAL_MODULES: DiagnosticModule[] = [
  // PC PERFORMANCE (5 real checks)
  {
    id: 'accumulated-junk',
    category: 'performance',
    title: 'Accumulated junk',
    description: 'User %TEMP% files, crash dumps, C:\\Windows\\Temp, and Recycle Bin items.',
    iconKey: 'trash',
    checkStatus: 'idle',
    findings: [],
  },
  {
    id: 'usability-issues',
    category: 'performance',
    title: 'Usability issues',
    description: 'Verified broken Desktop and Start Menu shortcuts on ready fixed local drives.',
    iconKey: 'mouse',
    checkStatus: 'idle',
    findings: [],
  },
  {
    id: 'windows-settings',
    category: 'performance',
    title: 'Windows update state',
    description: 'Checks whether Windows Update has a pending system restart.',
    iconKey: 'settings',
    checkStatus: 'idle',
    findings: [],
  },
  {
    id: 'system-errors',
    category: 'performance',
    title: 'System errors',
    description: 'Recent critical and error events in the Windows System Event Log (last 24h).',
    iconKey: 'alert',
    checkStatus: 'idle',
    findings: [],
  },
  {
    id: 'registry-errors',
    category: 'performance',
    title: 'Startup registry entries',
    description: 'HKCU\\Run entries pointing to missing local executables.',
    iconKey: 'database',
    checkStatus: 'idle',
    findings: [],
  },
  // BROWSER MAINTENANCE (1 real check)
  {
    id: 'browser-bottlenecks',
    category: 'internet',
    title: 'Browser caches',
    description: 'Edge, Chrome, and Brave local disk and code cache directories.',
    iconKey: 'gauge',
    checkStatus: 'idle',
    findings: [],
  },
  // WINDOWS SECURITY POSTURE (1 real check)
  {
    id: 'defender-firewall',
    category: 'protection',
    title: 'Defender & Firewall status',
    description: 'Checks Windows Defender real-time protection, signature age, and Windows Firewall profiles.',
    iconKey: 'lock',
    checkStatus: 'idle',
    findings: [],
  },
];

/**
 * Sample-only browser preview findings (used ONLY when !window.corepulseDesktop).
 * Clearly labeled as Sample Preview Mode in the UI.
 */
export const SAMPLE_PREVIEW_FINDINGS: Record<string, DiagnosticModule['findings']> = {
  'accumulated-junk': [
    {
      id: 'sample-temp-1',
      label: 'Sample Temporary Files',
      location: 'C:\\Users\\Preview\\AppData\\Local\\Temp',
      detail: 'Sample preview finding — run the Windows desktop app to scan your actual %TEMP% folder.',
      sizeMB: 642.4,
      impactLabel: '642 MB reclaimable (sample)',
      severity: 'high',
      selected: true,
      resolved: false,
    },
    {
      id: 'sample-recycle-1',
      label: 'Sample Recycle Bin Items',
      location: 'C:\\$Recycle.Bin',
      detail: 'Sample preview finding representing deleted items waiting in Recycle Bin.',
      sizeMB: 318.2,
      impactLabel: '318 MB reclaimable (sample)',
      severity: 'low',
      selected: true,
      resolved: false,
    },
  ],
  'usability-issues': [
    {
      id: 'sample-shortcut-1',
      label: 'Sample Broken Desktop Shortcuts',
      location: 'C:\\Users\\Preview\\Desktop',
      detail: 'Sample preview finding representing orphaned .lnk shortcuts.',
      impactLabel: '2 broken links (sample)',
      severity: 'low',
      selected: true,
      resolved: false,
    },
  ],
  'registry-errors': [
    {
      id: 'sample-run-1',
      label: 'Sample Orphaned Startup Entry',
      location: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
      detail: 'Sample preview entry pointing to a removed executable.',
      impactLabel: '1 invalid key (sample)',
      severity: 'medium',
      selected: true,
      resolved: false,
    },
  ],
  'browser-bottlenecks': [
    {
      id: 'sample-browser-1',
      label: 'Sample Chromium Disk Cache',
      location: 'Edge / Chrome Local Cache (Sample)',
      detail: 'Sample preview browser cache finding.',
      sizeMB: 412.6,
      impactLabel: '413 MB reclaimable (sample)',
      severity: 'medium',
      selected: true,
      resolved: false,
    },
  ],
};

// Fix 3: Start disabled by default; desktop hydrates actual state from Windows Task Scheduler.
export const INITIAL_SCHEDULE: ScanSchedule = {
  enabled: false,
  frequency: 'weekly',
  dayOfWeek: 'Wed',
  dayOfMonth: 1,
  time24: '14:55',
  pluggedInOnly: true,
};

export const PERFORMANCE_PROFILES: PerformanceProfile[] = [
  {
    id: 'work',
    title: 'Balanced Work',
    shortLabel: 'Work',
    tagline: 'Balanced responsiveness, quiet thermals, and standard display timeouts for daily office work.',
    iconKey: 'briefcase',
    defaultLevers: {
      powerPlan: { enabled: true, target: 'balanced' },
      displaySleep: {
        enabled: true,
        monitorAcMin: 15,
        standbyAcMin: 30,
        monitorDcMin: 5,
        standbyDcMin: 15,
      },
      gameMode: { enabled: true, value: false },
      transparency: { enabled: true, value: true },
      flushDns: { enabled: false },
    },
  },
  {
    id: 'gaming',
    title: 'Gaming Boost',
    shortLabel: 'Gaming',
    tagline: 'High Performance power, Windows Game Mode enabled, transparency off, and fresh DNS.',
    iconKey: 'gamepad',
    defaultLevers: {
      powerPlan: { enabled: true, target: 'high-performance' },
      displaySleep: {
        enabled: true,
        monitorAcMin: 30,
        standbyAcMin: 0,
        monitorDcMin: 10,
        standbyDcMin: 20,
      },
      gameMode: { enabled: true, value: true },
      transparency: { enabled: true, value: false },
      flushDns: { enabled: true },
    },
  },
  {
    id: 'movie',
    title: 'Cinema / Movie',
    shortLabel: 'Movie',
    tagline: 'Keeps display and PC awake while watching full-length films without fan noise spikes.',
    iconKey: 'film',
    defaultLevers: {
      powerPlan: { enabled: true, target: 'balanced' },
      displaySleep: {
        enabled: true,
        monitorAcMin: 0,
        standbyAcMin: 0,
        monitorDcMin: 0,
        standbyDcMin: 0,
      },
      gameMode: { enabled: true, value: false },
      transparency: { enabled: true, value: true },
      flushDns: { enabled: false },
    },
  },
  {
    id: 'design',
    title: 'Graphic Design',
    shortLabel: 'Design',
    tagline: 'Sustained High Performance CPU clocks without sleep interruptions during renders or exports.',
    iconKey: 'palette',
    defaultLevers: {
      powerPlan: { enabled: true, target: 'high-performance' },
      displaySleep: {
        enabled: true,
        monitorAcMin: 30,
        standbyAcMin: 0,
        monitorDcMin: 10,
        standbyDcMin: 30,
      },
      gameMode: { enabled: true, value: false },
      transparency: { enabled: true, value: false },
      flushDns: { enabled: false },
    },
  },
  {
    id: 'coding',
    title: 'Deep Coding',
    shortLabel: 'Coding',
    tagline: 'Fast builds and crisp non-transparent windows with fresh local DNS resolution.',
    iconKey: 'terminal',
    defaultLevers: {
      powerPlan: { enabled: true, target: 'high-performance' },
      displaySleep: {
        enabled: true,
        monitorAcMin: 30,
        standbyAcMin: 60,
        monitorDcMin: 10,
        standbyDcMin: 20,
      },
      gameMode: { enabled: true, value: false },
      transparency: { enabled: true, value: false },
      flushDns: { enabled: true },
    },
  },
  {
    id: 'battery',
    title: 'Battery Saver',
    shortLabel: 'Battery',
    tagline: 'Power Saver plan, short screen timeouts, and transparency off to stretch runtime away from AC.',
    iconKey: 'battery',
    defaultLevers: {
      powerPlan: { enabled: true, target: 'power-saver' },
      displaySleep: {
        enabled: true,
        monitorAcMin: 3,
        standbyAcMin: 10,
        monitorDcMin: 2,
        standbyDcMin: 5,
      },
      gameMode: { enabled: true, value: false },
      transparency: { enabled: true, value: false },
      flushDns: { enabled: false },
    },
  },
];

export const DEFAULT_CUSTOM_LEVERS_MAP = PERFORMANCE_PROFILES.reduce(
  (acc, profile) => {
    acc[profile.id] = {
      powerPlan: { ...profile.defaultLevers.powerPlan },
      displaySleep: { ...profile.defaultLevers.displaySleep },
      gameMode: { ...profile.defaultLevers.gameMode },
      transparency: { ...profile.defaultLevers.transparency },
      flushDns: { ...profile.defaultLevers.flushDns },
    };
    return acc;
  },
  {} as Record<PerformanceProfile['id'], PerformanceProfile['defaultLevers']>
);

export const SAMPLE_PROFILE_SYSTEM_STATE = {
  ok: true,
  capturedAt: '2026-12-17T08:00:00.000Z',
  powerSchemeGuid: '381b4222-f694-41f0-9685-ff5bb260df2e',
  powerSchemeName: 'Balanced (Sample Preview)',
  powerTarget: 'balanced' as const,
  timeouts: {
    monitorAcMin: 15,
    standbyAcMin: 30,
    monitorDcMin: 5,
    standbyDcMin: 15,
  },
  gameMode: { exists: true, value: 0 as const },
  transparency: { exists: true, value: 1 as const },
  error: null,
};

export const SAMPLE_BATTERY_REPORT: BatteryHealthReport = {
  present: true,
  deviceName: 'Sample Preview Laptop Battery',
  healthPercent: 87,
  wearPercent: 13.0,
  designCapacityMWh: 71040,
  fullChargeCapacityMWh: 61805,
  cycleCount: 164,
  chargePercent: 78,
  status: 'Sample Preview · Discharging',
  estimatedRuntimeMin: 312,
  dischargeRateMW: 11400,
};

export const SAMPLE_STARTUP_APPS: StartupApp[] = [
  {
    id: 'sample-st-1',
    name: 'Discord Update Helper (Sample)',
    publisher: 'Sample Preview Entry',
    category: 'Registry (HKCU\\Run)',
    impact: null,
    delaySeconds: null,
    enabled: true,
  },
  {
    id: 'sample-st-2',
    name: 'Steam Client Bootstrapper (Sample)',
    publisher: 'Sample Preview Entry',
    category: 'Registry (HKCU\\Run)',
    impact: null,
    delaySeconds: null,
    enabled: true,
  },
  {
    id: 'sample-st-3',
    name: 'OneDrive Sync Engine (Sample)',
    publisher: 'Sample Preview Entry',
    category: 'Registry (HKCU\\Run)',
    impact: null,
    delaySeconds: null,
    enabled: false,
  },
];

export const SAMPLE_DISK_CATEGORIES: DiskCategory[] = [
  {
    id: 'disk-temp',
    name: 'Measured Cleanable Temp & Cache',
    sizeGB: 1.4,
    color: '#F59E0B',
    description: 'Enumerated user temp files, crash dumps, browser caches, and Recycle Bin.',
    folders: [
      {
        id: 'f-temp-win',
        name: 'User Temp & Crash Dumps',
        path: '%TEMP% & C:\\Windows\\Temp',
        sizeGB: 0.65,
        cleanable: true,
      },
      {
        id: 'f-temp-shader',
        name: 'Browser Local Caches',
        path: 'Edge / Chrome / Brave Cache',
        sizeGB: 0.42,
        cleanable: true,
      },
      {
        id: 'f-temp-recycle',
        name: 'Windows Recycle Bin',
        path: 'C:\\$Recycle.Bin',
        sizeGB: 0.33,
        cleanable: true,
      },
    ],
  },
  {
    id: 'disk-other',
    name: 'Other Used Space (Not Broken Down)',
    sizeGB: 248.6,
    color: '#38BDF8',
    description: 'Windows OS, installed applications, user files, and system volume data.',
    folders: [
      {
        id: 'f-other-used',
        name: 'All Other Drive C:\\ Data',
        path: 'C:\\ (Requires full-volume indexing for breakdown)',
        sizeGB: 248.6,
        cleanable: false,
      },
    ],
  },
];

export const SAMPLE_LARGE_FILES: LargeFileItem[] = [
  {
    id: 'sample-lf-1',
    name: 'Sample_Windows_SDK_Archive.iso',
    path: 'C:\\Users\\Preview\\Downloads\\Sample_Windows_SDK_Archive.iso',
    folderLabel: 'Downloads',
    sizeMB: 2140.0,
    modifiedAt: '2026-08-14',
    extension: 'iso',
  },
  {
    id: 'sample-lf-2',
    name: 'Sample_Screen_Recording_4K.mp4',
    path: 'C:\\Users\\Preview\\Videos\\Sample_Screen_Recording_4K.mp4',
    folderLabel: 'Videos',
    sizeMB: 984.5,
    modifiedAt: '2026-09-02',
    extension: 'mp4',
  },
];

export const SAMPLE_TELEMETRY: TelemetryPoint[] = [
  { time: '14:40', cpu: 22, memory: 54, diskMBs: 12.4, networkMbps: 4.8 },
  { time: '14:41', cpu: 28, memory: 55, diskMBs: 16.2, networkMbps: 9.1 },
  { time: '14:42', cpu: 25, memory: 56, diskMBs: 8.6, networkMbps: 5.4 },
  { time: '14:43', cpu: 31, memory: 57, diskMBs: 19.3, networkMbps: 11.2 },
  { time: '14:44', cpu: 24, memory: 55, diskMBs: 9.8, networkMbps: 4.9 },
];

export const SAMPLE_PROCESSES: ActiveProcess[] = [
  {
    id: 'sample-p-1',
    pid: 14220,
    name: 'msedge (Sample)',
    category: 'Browser',
    cpuPercent: 6.4,
    memoryMB: 1380,
    canEndTask: true,
  },
  {
    id: 'sample-p-2',
    pid: 8912,
    name: 'Code (Sample)',
    category: 'Developer Tool',
    cpuPercent: 4.1,
    memoryMB: 940,
    canEndTask: true,
  },
  {
    id: 'sample-p-3',
    pid: 1024,
    name: 'explorer',
    category: 'Windows Shell',
    cpuPercent: 0.9,
    memoryMB: 165,
    canEndTask: false,
  },
  {
    id: 'sample-p-4',
    pid: 2048,
    name: 'ShellExperienceHost',
    category: 'Windows Shell',
    cpuPercent: 0.2,
    memoryMB: 78,
    canEndTask: false,
  },
];

export const INITIAL_HISTORY: ScanHistoryEntry[] = [];
