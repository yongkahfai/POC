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
 * Fix 4: Modules that currently have no automated Windows scanner implemented.
 * Must always render as 'not-scanned' — never 'All clear', 'Healthy', or 'Checked'.
 */
export const UNSCANNED_MODULE_IDS = new Set<string>([
  'dns-routing',
  'network-adapter',
  'background-bandwidth',
  'startup-threats',
  'browser-hijackers',
  'security-policies',
]);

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
    subtitle: 'Temporary files, broken shortcuts, event logs, and orphaned HKCU startup keys',
    accentColor: '#38BDF8',
  },
  internet: {
    id: 'internet',
    title: 'Browser & Network Checks',
    subtitle: 'Chromium disk & code cache cleanup plus manual network check placeholders',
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
  // PC PERFORMANCE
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
    description: 'Verified broken Desktop and Start Menu shortcuts on local fixed drives.',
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
  // INTERNET & BROWSER
  {
    id: 'browser-bottlenecks',
    category: 'internet',
    title: 'Browser caches',
    description: 'Edge, Chrome, and Brave local disk and code cache directories.',
    iconKey: 'gauge',
    checkStatus: 'idle',
    findings: [],
  },
  {
    id: 'dns-routing',
    category: 'internet',
    title: 'DNS cache diagnostics',
    description: 'DNS cache entries are normal in Windows and are not auto-flagged. Use Gaming Boost to manually flush DNS if needed.',
    iconKey: 'globe',
    checkStatus: 'not-scanned',
    findings: [],
  },
  {
    id: 'network-adapter',
    category: 'internet',
    title: 'Network adapter diagnostics',
    description: 'Automated adapter TCP/IP inspection is not implemented in this version.',
    iconKey: 'wifi',
    checkStatus: 'not-scanned',
    findings: [],
  },
  {
    id: 'background-bandwidth',
    category: 'internet',
    title: 'Background bandwidth audit',
    description: 'Per-app background bandwidth auditing is not implemented in this version.',
    iconKey: 'activity',
    checkStatus: 'not-scanned',
    findings: [],
  },
  // PROTECTION
  {
    id: 'defender-firewall',
    category: 'protection',
    title: 'Defender & Firewall status',
    description: 'Checks Windows Defender real-time protection, signature age, and Windows Firewall profiles.',
    iconKey: 'lock',
    checkStatus: 'idle',
    findings: [],
  },
  {
    id: 'startup-threats',
    category: 'protection',
    title: 'Startup malware heuristics',
    description: 'Signature-based startup threat scanning is not implemented; rely on Windows Defender.',
    iconKey: 'shield-alert',
    checkStatus: 'not-scanned',
    findings: [],
  },
  {
    id: 'browser-hijackers',
    category: 'protection',
    title: 'Browser extension audit',
    description: 'Automated browser extension policy auditing is not implemented in this version.',
    iconKey: 'search-alert',
    checkStatus: 'not-scanned',
    findings: [],
  },
  {
    id: 'security-policies',
    category: 'protection',
    title: 'UAC & BitLocker audit',
    description: 'Automated UAC and BitLocker policy inspection is not implemented in this version.',
    iconKey: 'shield-check',
    checkStatus: 'not-scanned',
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
    id: 'gaming',
    desktopId: 'gaming-boost',
    title: 'Gaming Boost',
    tagline: 'Switches Windows to High Performance and manually refreshes DNS.',
    windowsPlan: 'Windows High Performance Plan',
    actions: [
      'Activates High Performance Windows power scheme via powercfg',
      'Manually flushes local Windows DNS resolver cache (ipconfig /flushdns)',
      'Reversible anytime from Startup & Undo',
    ],
  },
  {
    id: 'work',
    desktopId: 'balanced',
    title: 'Balanced Work',
    tagline: 'Recommended Windows default balancing responsiveness and acoustics.',
    windowsPlan: 'Windows Balanced Plan',
    actions: [
      'Activates standard Windows Balanced power scheme',
      'Allows dynamic CPU frequency scaling for quiet thermals',
      'Does not alter DNS cache or network settings',
    ],
  },
  {
    id: 'battery',
    desktopId: 'silent-battery',
    title: 'Battery Saver',
    tagline: 'Reduces background power draw to stretch laptop battery runtime.',
    windowsPlan: 'Windows Power Saver Plan',
    actions: [
      'Activates Windows Power Saver power scheme',
      'Throttles idle processor boost states to lower heat',
      'Recommended when traveling away from AC power',
    ],
  },
];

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
