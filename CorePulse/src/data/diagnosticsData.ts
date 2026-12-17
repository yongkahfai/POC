import appIconUrl from '../assets/images/corepulse_app_icon_1797490224351.jpg';
import heroIllustrationUrl from '../assets/images/hero_pc_diagnostic_1797421206297.jpg';
import {
  ActiveProcess,
  CategoryMeta,
  DiagnosticModule,
  DiskCategory,
  ScanSchedule,
  StartupApp,
} from '../types/performance';

export const CATEGORY_META: Record<CategoryMeta['id'], CategoryMeta> = {
  tuneup: {
    id: 'tuneup',
    title: 'PC Tune-up',
    headline: 'Show your computer some extra love',
    description:
      'Even the best computer will benefit from periodic tune-ups. Get a tune-up and get more done with our powerful app.',
  },
  internet: {
    id: 'internet',
    title: 'Internet Performance',
    headline: 'Keep your connection crisp and responsive',
    description:
      'Clear stale routing tables, eliminate background bandwidth hogs, and tune browser caches so pages and streams load smoothly.',
  },
  security: {
    id: 'security',
    title: 'Malware & Security',
    headline: 'Stay ahead of silent threats and misconfigurations',
    description:
      'Verify Windows Defender policies, inspect suspicious startup hooks, and clean browser hijackers before they compromise your data.',
  },
};

export const INITIAL_DIAGNOSTIC_MODULES: DiagnosticModule[] = [
  // PC Tune-up (5 modules matching screenshot)
  {
    id: 'accumulated-junk',
    categoryId: 'tuneup',
    title: 'Accumulated Junk',
    subtitle: 'Streamlining PC by purging accumulated digital clutter',
    explanation:
      'Inspects Windows temporary directories, update installer caches, crash dumps, and orphaned browser cache artifacts to safely reclaim drive space.',
    iconName: 'trash',
    findings: [
      {
        id: 'junk-win-temp',
        label: 'Windows Temporary & Update Cache',
        location: 'C:\\Windows\\Temp · SoftwareDistribution\\Download',
        detail: '1,482 leftover setup packages and temporary logs from recent updates.',
        sizeMB: 1420,
        impactLabel: '1.42 GB reclaimable',
        severity: 'high',
        selected: true,
        resolved: false,
      },
      {
        id: 'junk-browser-cache',
        label: 'Stale Chromium & Edge Shader Cache',
        location: '%LOCALAPPDATA%\\Microsoft\\Edge\\User Data\\Cache',
        detail: 'Expired media thumbnails and GPU cache blobs older than 30 days.',
        sizeMB: 685,
        impactLabel: '685 MB reclaimable',
        severity: 'medium',
        selected: true,
        resolved: false,
      },
      {
        id: 'junk-prefetch',
        label: 'Orphaned Crash Dumps & Prefetch Logs',
        location: 'C:\\Windows\\Minidump · %LOCALAPPDATA%\\CrashDumps',
        detail: 'Historical application crash reports no longer needed for diagnostics.',
        sizeMB: 310,
        impactLabel: '310 MB reclaimable',
        severity: 'low',
        selected: true,
        resolved: false,
      },
    ],
  },
  {
    id: 'usability-issues',
    categoryId: 'tuneup',
    title: 'Usability Issues',
    subtitle: 'Optimizing PC functionality for effortless user experience',
    explanation:
      'Detects broken desktop shortcuts, sluggish shell context-menu extensions, and stalled search indexing entries that slow down File Explorer.',
    iconName: 'pointer',
    findings: [
      {
        id: 'usability-shortcuts',
        label: 'Broken Start Menu & Desktop Shortcuts',
        location: '%APPDATA%\\Microsoft\\Windows\\Start Menu',
        detail: '9 shortcuts pointing to uninstalled executables causing Explorer delays.',
        impactLabel: '9 broken links',
        severity: 'low',
        selected: true,
        resolved: false,
      },
      {
        id: 'usability-search-index',
        label: 'Fragmented Windows Search Index',
        location: 'Windows Search Service (WSearch)',
        detail: 'Rebuilding stale index metadata speeds up Start and Explorer queries.',
        impactLabel: 'Medium responsiveness gain',
        severity: 'medium',
        selected: true,
        resolved: false,
      },
    ],
  },
  {
    id: 'windows-settings',
    categoryId: 'tuneup',
    title: 'Windows Settings',
    subtitle: 'Refining Windows settings for smoother system performance',
    explanation:
      'Audits power plan throttling, background app wake timers, and visual telemetry overhead to keep responsiveness high without sacrificing battery life.',
    iconName: 'grid',
    findings: [
      {
        id: 'settings-bg-apps',
        label: 'Unnecessary Background UWP Sync Tasks',
        location: 'Windows Power & Background Policy',
        detail: '6 inactive apps waking the CPU while on AC power.',
        impactLabel: 'Lower idle CPU load',
        severity: 'medium',
        selected: true,
        resolved: false,
      },
    ],
  },
  {
    id: 'system-errors',
    categoryId: 'tuneup',
    title: 'Systems Errors',
    subtitle: 'Resolving system errors to ensure improved stability',
    explanation:
      'Checks Windows Event Log fault patterns, component store integrity (CBS/DISM), and pending driver service restarts to prevent unexpected freezes.',
    iconName: 'alert',
    findings: [
      {
        id: 'syserr-dism',
        label: 'Pending Component Store Cleanup',
        location: 'C:\\Windows\\WinSxS\\ManifestCache',
        detail: 'Superseded system library references flagged in Event Viewer.',
        sizeMB: 420,
        impactLabel: 'Improved OS stability',
        severity: 'high',
        selected: true,
        resolved: false,
      },
    ],
  },
  {
    id: 'registry-errors',
    categoryId: 'tuneup',
    title: 'Registry Errors',
    subtitle: 'Correcting registry errors to optimize system speed',
    explanation:
      'Safely validates uninstall paths, obsolete file-type associations, and missing shared DLL pointers with automatic pre-repair restore snapshots.',
    iconName: 'sliders',
    findings: [
      {
        id: 'reg-orphaned-dll',
        label: 'Obsolete Shared DLL & Uninstall Keys',
        location: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\SharedDLLs',
        detail: '24 orphaned registry pointers left behind by previous software updates.',
        impactLabel: '24 invalid keys',
        severity: 'medium',
        selected: true,
        resolved: false,
      },
      {
        id: 'reg-file-assoc',
        label: 'Unmapped File Extension Handlers',
        location: 'HKCU\\Software\\Classes',
        detail: '7 deprecated extension associations causing open-with prompts.',
        impactLabel: '7 stale entries',
        severity: 'low',
        selected: true,
        resolved: false,
      },
    ],
  },

  // Internet Performance (4 modules)
  {
    id: 'dns-routing',
    categoryId: 'internet',
    title: 'DNS & Routing Cache',
    subtitle: 'Flushing stale host lookups for faster page resolution',
    explanation:
      'Clears outdated DNS resolver cache entries and validates IPv4/IPv6 gateway latency so web domains resolve cleanly.',
    iconName: 'globe',
    findings: [
      {
        id: 'net-dns-stale',
        label: 'Outdated Local DNS Resolver Entries',
        location: 'Windows DNS Client Service (Dnscache)',
        detail: '112 cached host entries with expired TTLs slowing initial connections.',
        impactLabel: 'Faster domain lookup',
        severity: 'medium',
        selected: true,
        resolved: false,
      },
    ],
  },
  {
    id: 'browser-bottlenecks',
    categoryId: 'internet',
    title: 'Browser Bottlenecks',
    subtitle: 'Trimming bloated cookies, session storage, and extensions',
    explanation:
      'Compacts browser SQLite history databases and removes tracking cookies that delay tab startup and page rendering.',
    iconName: 'gauge',
    findings: [
      {
        id: 'net-browser-db',
        label: 'Fragmented Browser Session Databases',
        location: 'Edge & Chrome Local Storage',
        detail: '215 MB of redundant session caches and third-party tracking cookies.',
        sizeMB: 215,
        impactLabel: '215 MB reclaimable',
        severity: 'medium',
        selected: true,
        resolved: false,
      },
    ],
  },
  {
    id: 'network-adapter',
    categoryId: 'internet',
    title: 'Adapter & TCP Stack',
    subtitle: 'Tuning Wi-Fi and Ethernet throughput parameters',
    explanation:
      'Checks Winsock catalog cleanliness, auto-tuning TCP receive windows, and Wi-Fi power-saving aggression that causes micro-stutters.',
    iconName: 'wifi',
    findings: [
      {
        id: 'net-tcp-autotune',
        label: 'Suboptimal Wi-Fi Power-Save Throttling',
        location: 'Intel Wi-Fi 6E AX211 Adapter Policy',
        detail: 'Aggressive link sleep enabled on AC power, adding 18ms jitter spikes.',
        impactLabel: 'Lower latency spikes',
        severity: 'low',
        selected: true,
        resolved: false,
      },
    ],
  },
  {
    id: 'background-bandwidth',
    categoryId: 'internet',
    title: 'Background Bandwidth',
    subtitle: 'Identifying peer-to-peer update and sync congestion',
    explanation:
      'Inspects Windows Delivery Optimization peer uploads and idle cloud sync queues competing with foreground video calls.',
    iconName: 'activity',
    findings: [],
  },

  // Malware & Security (4 modules)
  {
    id: 'startup-threats',
    categoryId: 'security',
    title: 'Startup & Task Audit',
    subtitle: 'Verifying scheduled tasks and autorun entries for tampering',
    explanation:
      'Cross-checks HKCU/HKLM Run keys and Task Scheduler triggers against verified digital signatures to catch unsigned persistence.',
    iconName: 'shield',
    findings: [
      {
        id: 'sec-unsigned-helper',
        label: 'Unverified Background Updater Task',
        location: 'Task Scheduler \\ LegacyMediaHelperUpdate',
        detail: 'Deprecated third-party updater running at logon without valid signature.',
        impactLabel: 'Medium security risk',
        severity: 'high',
        selected: true,
        resolved: false,
      },
    ],
  },
  {
    id: 'browser-hijackers',
    categoryId: 'security',
    title: 'Adware & Browser Hijackers',
    subtitle: 'Detecting intrusive search redirects and rogue extensions',
    explanation:
      'Audits installed browser extension manifests and default search provider policies for potentially unwanted programs (PUPs).',
    iconName: 'bug',
    findings: [
      {
        id: 'sec-pup-ext',
        label: 'Potentially Unwanted Coupon Extension',
        location: 'Browser Extension Store · DealScout Helper',
        detail: 'Requests broad page-read permissions across shopping and banking tabs.',
        impactLabel: 'Privacy risk removed',
        severity: 'high',
        selected: true,
        resolved: false,
      },
    ],
  },
  {
    id: 'defender-firewall',
    categoryId: 'security',
    title: 'Defender & Firewall Guard',
    subtitle: 'Ensuring real-time protection and definitions stay current',
    explanation:
      'Confirms Windows Defender real-time scanning, SmartScreen filtering, and inbound firewall profiles are active across public networks.',
    iconName: 'lock',
    findings: [],
  },
  {
    id: 'security-policies',
    categoryId: 'security',
    title: 'Privacy & Policy Hygiene',
    subtitle: 'Reviewing stale credentials and open diagnostic telemetry',
    explanation:
      'Flags expired cached network credentials and overly permissive temporary share settings on public Wi-Fi profiles.',
    iconName: 'fileCheck',
    findings: [
      {
        id: 'sec-stale-cred',
        label: 'Cached Public Network Discovery Enabled',
        location: 'Windows Advanced Sharing Settings',
        detail: 'Network discovery remains active on public Wi-Fi profile.',
        impactLabel: 'Hardened Wi-Fi privacy',
        severity: 'medium',
        selected: true,
        resolved: false,
      },
    ],
  },
];

export const INITIAL_SCHEDULE: ScanSchedule = {
  enabled: true,
  frequency: 'weekly',
  dayOfWeek: 'Wed',
  dayOfMonth: 15,
  time24: '14:55',
  pluggedInOnly: true,
};

export const INITIAL_STARTUP_APPS: StartupApp[] = [
  {
    id: 'st-teams',
    name: 'Microsoft Teams',
    publisher: 'Microsoft Corporation',
    category: 'Communication',
    impact: 'High',
    delaySeconds: 4.8,
    enabled: true,
  },
  {
    id: 'st-adobe',
    name: 'Creative Cloud Desktop',
    publisher: 'Adobe Inc.',
    category: 'Creative Suite',
    impact: 'High',
    delaySeconds: 5.4,
    enabled: true,
  },
  {
    id: 'st-steam',
    name: 'Steam Client Bootstrapper',
    publisher: 'Valve Corporation',
    category: 'Gaming',
    impact: 'High',
    delaySeconds: 3.9,
    enabled: true,
  },
  {
    id: 'st-spotify',
    name: 'Spotify Web Helper',
    publisher: 'Spotify AB',
    category: 'Media',
    impact: 'Medium',
    delaySeconds: 2.3,
    enabled: true,
  },
  {
    id: 'st-onedrive',
    name: 'Microsoft OneDrive',
    publisher: 'Microsoft Corporation',
    category: 'Cloud Storage',
    impact: 'Medium',
    delaySeconds: 2.6,
    enabled: true,
  },
  {
    id: 'st-discord',
    name: 'Discord Update Service',
    publisher: 'Discord Inc.',
    category: 'Communication',
    impact: 'Medium',
    delaySeconds: 2.1,
    enabled: false,
  },
  {
    id: 'st-realtek',
    name: 'Realtek HD Audio Universal',
    publisher: 'Realtek Semiconductor',
    category: 'Hardware Driver',
    impact: 'Low',
    delaySeconds: 0.7,
    enabled: true,
  },
  {
    id: 'st-security',
    name: 'Windows Security Notification',
    publisher: 'Microsoft Corporation',
    category: 'System Security',
    impact: 'Low',
    delaySeconds: 0.4,
    enabled: true,
  },
];

export const TOTAL_DISK_GB = 512;

export const INITIAL_DISK_CATEGORIES: DiskCategory[] = [
  {
    id: 'disk-apps',
    name: 'Installed Apps & Games',
    description: 'Program Files, Steam libraries, and developer toolchains',
    color: '#3B82F6',
    sizeGB: 148.4,
    cleanable: false,
    folders: [
      {
        id: 'f-prog',
        name: 'Program Files & x86',
        path: 'C:\\Program Files',
        sizeGB: 64.2,
        cleanable: false,
        cleaned: false,
      },
      {
        id: 'f-games',
        name: 'Game Libraries',
        path: 'C:\\Games\\SteamLibrary',
        sizeGB: 84.2,
        cleanable: false,
        cleaned: false,
      },
    ],
  },
  {
    id: 'disk-system',
    name: 'Windows OS & Reserved',
    description: 'Core operating system files, pagefile, and hibernation image',
    color: '#6366F1',
    sizeGB: 78.6,
    cleanable: false,
    folders: [
      {
        id: 'f-win',
        name: 'Windows Core',
        path: 'C:\\Windows',
        sizeGB: 54.1,
        cleanable: false,
        cleaned: false,
      },
      {
        id: 'f-page',
        name: 'Virtual Memory & Hibernation',
        path: 'C:\\pagefile.sys · hiberfil.sys',
        sizeGB: 24.5,
        cleanable: false,
        cleaned: false,
      },
    ],
  },
  {
    id: 'disk-media',
    name: 'Documents, Projects & Media',
    description: 'User workspace files, recordings, and downloads',
    color: '#14B8A6',
    sizeGB: 86.2,
    cleanable: false,
    folders: [
      {
        id: 'f-docs',
        name: 'Workspaces & Documents',
        path: 'C:\\Users\\Admin\\Documents',
        sizeGB: 49.5,
        cleanable: false,
        cleaned: false,
      },
      {
        id: 'f-dl',
        name: 'Downloads Archive',
        path: 'C:\\Users\\Admin\\Downloads',
        sizeGB: 36.7,
        cleanable: false,
        cleaned: false,
      },
    ],
  },
  {
    id: 'disk-temp',
    name: 'Temporary & Cache Files',
    description: 'Safe-to-remove Windows update caches, installers, and Recycle Bin',
    color: '#F59E0B',
    sizeGB: 14.8,
    cleanable: true,
    folders: [
      {
        id: 'f-temp-win',
        name: 'Windows Update & Temp Cache',
        path: 'C:\\Windows\\Temp',
        sizeGB: 6.4,
        cleanable: true,
        cleaned: false,
      },
      {
        id: 'f-temp-recycle',
        name: 'Recycle Bin',
        path: 'C:\\$Recycle.Bin',
        sizeGB: 5.2,
        cleanable: true,
        cleaned: false,
      },
      {
        id: 'f-temp-shader',
        name: 'DirectX & Browser Caches',
        path: '%LOCALAPPDATA%\\D3DSCache',
        sizeGB: 3.2,
        cleanable: true,
        cleaned: false,
      },
    ],
  },
];

export const INITIAL_PROCESSES: ActiveProcess[] = [
  {
    id: 'proc-edge',
    name: 'Microsoft Edge (14 tabs)',
    category: 'App',
    cpuPercent: 8.4,
    memoryMB: 1480,
    diskMBs: 1.8,
    canEndTask: true,
  },
  {
    id: 'proc-code',
    name: 'Visual Studio Code',
    category: 'App',
    cpuPercent: 5.2,
    memoryMB: 1120,
    diskMBs: 0.9,
    canEndTask: true,
  },
  {
    id: 'proc-teams',
    name: 'Microsoft Teams',
    category: 'Background',
    cpuPercent: 3.7,
    memoryMB: 690,
    diskMBs: 0.4,
    canEndTask: true,
  },
  {
    id: 'proc-dwm',
    name: 'Desktop Window Manager',
    category: 'System',
    cpuPercent: 2.1,
    memoryMB: 245,
    diskMBs: 0.1,
    canEndTask: false,
  },
  {
    id: 'proc-defender',
    name: 'Antimalware Service Executable',
    category: 'System',
    cpuPercent: 1.8,
    memoryMB: 310,
    diskMBs: 2.4,
    canEndTask: false,
  },
  {
    id: 'proc-spotify',
    name: 'Spotify Desktop',
    category: 'App',
    cpuPercent: 1.4,
    memoryMB: 380,
    diskMBs: 0.3,
    canEndTask: true,
  },
];

export const HERO_ILLUSTRATION_SRC = heroIllustrationUrl;
export const APP_ICON_SRC = appIconUrl;
