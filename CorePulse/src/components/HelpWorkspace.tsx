import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowDownToLine,
  BatteryCharging,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  HardDrive,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Terminal,
  X,
} from 'lucide-react';
import { WorkspaceSection } from '../types/performance';

interface HelpWorkspaceProps {
  onSelectSection: (section: WorkspaceSection) => void;
}

interface HelpFeatureDetail {
  label: string;
  meaning: string;
  mechanism: string;
  reversibility: string;
}

interface HelpGuideTopic {
  id: string;
  title: string;
  summary: string;
  targetSection?: WorkspaceSection;
  targetLabel?: string;
  elevationNote: string;
  icon: typeof ShieldCheck;
  keywords: string[];
  details: HelpFeatureDetail[];
}

const HELP_TOPICS: HelpGuideTopic[] = [
  {
    id: 'overview-diagnostics',
    title: 'Health Overview & Diagnostic Scan',
    summary:
      'Scans seven real Windows areas, reports exact file counts and sizes, and only cleans targets you explicitly confirm.',
    targetSection: 'overview',
    targetLabel: 'Open Health Overview',
    elevationNote: 'Standard User scans user folders; Administrator adds C:\\Windows\\Temp & Defender updates.',
    icon: ShieldCheck,
    keywords: [
      'scan',
      'diagnostics',
      'temp',
      'junk',
      'cache',
      'recycle bin',
      'shortcuts',
      'defender',
      'firewall',
      'registry',
      'schedule',
      'task scheduler',
      'partial',
      'locked',
      'junction',
    ],
    details: [
      {
        label: '7 Real Diagnostic Modules',
        meaning:
          'Checks User & System Temp files, Browser Local Caches (Edge/Chrome/Brave), Recycle Bin, Broken Desktop/Start Menu Shortcuts, Orphaned HKCU\\Run Startup Keys, Windows Settings, and Windows Defender/Firewall health.',
        mechanism:
          'Reads exact file paths and Windows status locally—unreadable checks are reported honestly as Unavailable rather than faked as healthy.',
        reversibility: 'Read-only during scan; nothing changes until you confirm a repair.',
      },
      {
        label: 'Partial Cleanup & Locked File Safety',
        meaning:
          'Running browsers or Windows services often lock active temp or cache files. CorePulse skips locked files safely without crashing and marks the finding as Partially Cleaned.',
        mechanism:
          'Unlocked files are deleted and counted while locked paths remain tracked so you can close the app and retry cleanly.',
        reversibility: 'Temp/cache file deletion is permanent; review the confirmation list first.',
      },
      {
        label: 'Live Recycle Bin & Junction Guard',
        meaning:
          'Before emptying the Recycle Bin, CorePulse warns that clearing removes everything currently in the bin (not only scan-time items). Every folder cleanup checks roots, ancestors, and children for symlinks or NTFS junctions.',
        mechanism:
          'Uses full-chain realpath verification so redirected folders can never delete files outside safe temp/cache roots.',
        reversibility: 'Recycle Bin empty is permanent once confirmed.',
      },
      {
        label: 'Scheduled Scans (Windows Task Scheduler)',
        meaning:
          'Registers a real daily, weekly, or monthly background scan task in Windows Task Scheduler with optional Plugged-In Only protection.',
        mechanism:
          'Runs CorePulse headlessly with --scheduled-scan. If Plugged-In Only is enabled (or Task XML cannot be read), CorePulse fails closed unless AC power is verified Online.',
        reversibility: 'Toggle off anytime to delete the scheduled task from Windows.',
      },
    ],
  },
  {
    id: 'activity-profiles',
    title: 'Activity Optimization Profiles (6 Modes)',
    summary:
      'One-click activity presets for Work, Gaming, Movie, Design, Coding, and Battery—built strictly from real, verifiable Windows settings.',
    targetSection: 'profiles',
    targetLabel: 'Open Profiles',
    elevationNote: 'Works as Standard User or Administrator (some Modern Standby laptops restrict hidden power plans).',
    icon: Sliders,
    keywords: [
      'profile',
      'work',
      'gaming',
      'movie',
      'design',
      'coding',
      'battery',
      'powercfg',
      'power plan',
      'game mode',
      'transparency',
      'sleep',
      'display',
      'dns',
      'baseline',
      'restore',
      'customize',
    ],
    details: [
      {
        label: 'Six Purpose-Built Presets',
        meaning:
          'Work (Balanced defaults), Gaming (High Performance + Game Mode On + Transparency Off + DNS flush), Movie (Never sleep/dim display), Design (High Performance + no sleep during renders), Coding (High Performance + crisp non-transparent UI + DNS flush), and Battery (Power Saver + short screen timers).',
        mechanism:
          'Executes each enabled lever sequentially and reports exact per-lever Applied, Failed, or Skipped outcomes—never pretending a blocked power plan succeeded.',
        reversibility: 'All OS levers except DNS flush are reversible via Restore Baseline or Safe Undo.',
      },
      {
        label: 'Per-Profile Customization',
        meaning:
          'Click Customize on any preset to enable/disable individual levers (Power Plan, AC/DC Display & Sleep timeouts, Game Mode, Visual Transparency, DNS Flush) or reset back to factory defaults.',
        mechanism:
          'Auto-saves to your local profile store so switching profiles from either the window or the Windows System Tray uses your exact customized settings.',
        reversibility: 'Click Reset Defaults inside any profile customizer anytime.',
      },
      {
        label: 'One-Click Restore Baseline',
        meaning:
          'Before your very first profile switch, CorePulse snapshots your exact pre-session Windows configuration—including OEM power scheme GUIDs, AC/DC display & sleep minutes, and whether Game Mode/Transparency registry values originally existed.',
        mechanism:
          'Restores the original power GUID first, then restores original AC/DC timeouts on that scheme, then restores or removes the exact HKCU registry values.',
        reversibility: 'Lossless revert back to your pre-session Windows baseline.',
      },
      {
        label: 'One-Shot DNS Resolver Flush',
        meaning:
          'Clears cached hostname-to-IP records in Windows to fix stale DNS routes before gaming or dev sessions.',
        mechanism: 'Runs native Windows ipconfig /flushdns directly with no shell interpolation.',
        reversibility: 'One-shot action (Windows automatically rebuilds DNS cache as you browse).',
      },
    ],
  },
  {
    id: 'system-tray',
    title: 'Windows System Tray & Context Menu',
    summary:
      'Keep CorePulse tucked quietly in the Windows notification area so you can switch profiles, restore baseline, or run quick tools with a single right-click.',
    targetSection: 'profiles',
    targetLabel: 'Configure Tray Settings',
    elevationNote: 'Native tray runs in the Windows desktop app (single-instance focus restores your existing window).',
    icon: ArrowDownToLine,
    keywords: [
      'tray',
      'minimize',
      'close',
      'context menu',
      'notification area',
      'quit',
      'background',
      'taskbar',
    ],
    details: [
      {
        label: 'Minimize to Tray & Close-to-Tray',
        meaning:
          'Click the Tray button in the header (or click Close X while "Keep running in System Tray when closing window" is on) to hide CorePulse cleanly without shutting down.',
        mechanism:
          'Left-click or double-click the tray icon—or launch CorePulse again—to bring the window immediately back into focus without spawning duplicates.',
        reversibility: 'Toggle "Keep in Tray on Close" off anytime, or choose Quit CorePulse in the tray menu.',
      },
      {
        label: 'Right-Click Tray Context Menu',
        meaning:
          'Switch directly between all 6 profiles (using your customized toggles), click Restore Original Baseline, trigger Run Quick Scan, jump to Open Live Monitor, run Flush DNS Cache, or exit completely.',
        mechanism:
          'Synced two-way with the main window—any change made from the tray immediately updates the UI, tooltip, and baseline status.',
        reversibility: 'Profile switches made from the tray still capture and respect your Restore Baseline snapshot.',
      },
    ],
  },
  {
    id: 'battery-health',
    title: 'Battery Health Telemetry',
    summary:
      'Measures real laptop battery wear, capacity loss, charge cycles, and live power draw directly from Windows hardware sensors.',
    targetSection: 'battery',
    targetLabel: 'Open Battery Health',
    elevationNote: 'Works on Windows laptops with WMI battery classes; desktop PCs show No Battery Detected.',
    icon: BatteryCharging,
    keywords: [
      'battery',
      'wear',
      'health',
      'cycle',
      'mwh',
      'design capacity',
      'full charge',
      'discharge',
      'laptop',
      'wmi',
    ],
    details: [
      {
        label: 'Health % & Wear %',
        meaning:
          'Compares your battery’s current Full Charge Capacity (mWh) against its factory Design Capacity (mWh) to show true physical degradation.',
        mechanism:
          'Queries Windows WMI BatteryStaticData, BatteryFullChargedCapacity, and BatteryCycleCount.',
        reversibility: '100% read-only hardware diagnostic.',
      },
      {
        label: 'Live Status & Discharge Rate',
        meaning:
          'Shows whether the laptop is Charging, Plugged In, or On Battery along with estimated runtime and live discharge wattage (mW) when reported by firmware.',
        mechanism:
          'Fields unsupported by a specific laptop’s ACPI firmware are shown honestly as unavailable rather than guessed.',
        reversibility: '100% read-only.',
      },
    ],
  },
  {
    id: 'storage-hunter',
    title: 'Storage Breakdown & Large File Hunter',
    summary:
      'Shows an honest Drive C:\\ space breakdown and scans user folders for 50 MB+ files you can inspect or move safely to the Recycle Bin.',
    targetSection: 'storage',
    targetLabel: 'Open Storage & Hunter',
    elevationNote: 'Standard User cleans user temp/caches; Administrator adds C:\\Windows\\Temp.',
    icon: HardDrive,
    keywords: [
      'storage',
      'disk',
      'drive c',
      'large files',
      'hunter',
      '50 mb',
      'clean',
      'trash',
      'explorer',
      'downloads',
    ],
    details: [
      {
        label: 'Honest Drive C:\\ Breakdown',
        meaning:
          'Separates actually measured cleanable files (User/System Temp, Browser Caches, Recycle Bin) from Other Used Space instead of guessing fake OS/App percentages.',
        mechanism:
          'Reads live Drive C:\\ capacity via Get-PSDrive and enumerates cleanable targets with strict root-junction checks.',
        reversibility: 'Temp/cache and Recycle Bin cleanups require explicit confirmation and are permanent.',
      },
      {
        label: 'Large File Hunter (50 MB+)',
        meaning:
          'Scans your Downloads, Desktop, Documents, and Videos folders to surface large installers, archives, or videos consuming disk space.',
        mechanism:
          'Provides two safe actions per file: Show in Folder (opens File Explorer) or Move to Recycle Bin (uses Windows shell trash so you can still recover files).',
        reversibility: 'Files moved via Large File Hunter go to Windows Recycle Bin and remain recoverable until emptied.',
      },
    ],
  },
  {
    id: 'startup-undo',
    title: 'Startup Manager & Safe Undo Log',
    summary:
      'Controls which apps launch when you sign into Windows without deleting their startup commands, paired with a clear log of reversible changes.',
    targetSection: 'startup',
    targetLabel: 'Open Startup & Undo',
    elevationNote: 'Works as Standard User or Administrator for per-user HKCU startup items.',
    icon: RotateCcw,
    keywords: [
      'startup',
      'boot',
      'startupapproved',
      'undo',
      'restore',
      'run key',
      'revert',
      'log',
    ],
    details: [
      {
        label: 'Non-Destructive Startup Toggles',
        meaning:
          'Disabling a startup app stops it from launching at sign-in without erasing its registry command—matching Windows Task Manager’s native behavior.',
        mechanism:
          'Writes the standard 12-byte REG_BINARY flag in HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run.',
        reversibility: 'Fully reversible with one click in Startup Manager or Safe Undo.',
      },
      {
        label: 'Safe Undo Log',
        meaning:
          'Tracks startup toggles, removed orphaned HKCU\\Run keys, and profile changes in one place so you can roll back reversible actions quickly.',
        mechanism:
          'Clearly distinguishes reversible items (Undo button) from permanent actions like deleted temp files or DNS flushes.',
        reversibility: 'Reversible entries remain undoable until reverted or cleared.',
      },
    ],
  },
  {
    id: 'live-monitor',
    title: 'Live Resource Monitor & Process Guard',
    summary:
      'Tracks real-time CPU, RAM, physical disk I/O, and network activity while letting you safely stop unresponsive non-system apps.',
    targetSection: 'monitor',
    targetLabel: 'Open Live Monitor',
    elevationNote: 'Standard User can end their own apps; Administrator can end elevated user apps.',
    icon: Activity,
    keywords: [
      'monitor',
      'cpu',
      'ram',
      'memory',
      'disk',
      'network',
      'process',
      'end task',
      'protected',
      'telemetry',
    ],
    details: [
      {
        label: 'Real-Time Hardware Charts',
        meaning:
          'Displays live system CPU utilization, memory usage, physical disk throughput (MB/s), and network speed (Mbps) with a Pause/Resume toggle.',
        mechanism:
          'Computes true CPU percentages from consecutive OS counter deltas and per-process processor time deltas.',
        reversibility: 'Read-only monitoring.',
      },
      {
        label: 'Protected Process Guardrail',
        meaning:
          'Lets you terminate hung user applications (with confirmation) while blocking termination of critical Windows components.',
        mechanism:
          'Enforces a strict denylist (System, PID ≤ 4, csrss, lsass, winlogon, svchost, dwm, explorer, Defender, and CorePulse itself).',
        reversibility: 'Ending a process closes that app immediately; save unsaved work in that app first.',
      },
    ],
  },
  {
    id: 'elevation-privacy',
    title: 'Administrator Mode, Privacy & Preview Mode',
    summary:
      'Understand how Windows elevation works across EXE vs Store builds, how your privacy is protected, and what Browser Sample Preview shows.',
    elevationNote: '100% offline engine — zero cloud accounts, zero telemetry, zero ads or paywalls.',
    icon: ShieldAlert,
    keywords: [
      'admin',
      'administrator',
      'uac',
      'standard user',
      'msix',
      'store',
      'exe',
      'privacy',
      'offline',
      'preview',
      'sample',
    ],
    details: [
      {
        label: 'Standalone EXE vs Microsoft Store / Standard User',
        meaning:
          'The standalone Windows EXE requests Administrator elevation at startup. If launched without Admin (such as Microsoft Store MSIX or dev mode), CorePulse opens immediately and shows a yellow banner with an on-demand "Restart as Administrator" button.',
        mechanism:
          'Standard User mode still supports user temp cleanup, startup toggles, activity profiles, battery health, and tray switching; Admin unlocks C:\\Windows\\Temp, Defender updates, and highest-privilege scheduled scans.',
        reversibility: 'Elevation only applies to the relaunched CorePulse session.',
      },
      {
        label: 'Offline Local-Only Privacy',
        meaning:
          'All scans, profile switches, baseline snapshots, and logs stay strictly on your PC inside local user data. CorePulse never sends analytics, hardware fingerprints, or file lists over the internet.',
        mechanism:
          'Zero external API calls and 100% locally bundled offline fonts and assets.',
        reversibility: 'Clear Scan History or Undo logs locally anytime.',
      },
      {
        label: 'Browser Sample Preview Mode',
        meaning:
          'When viewing CorePulse inside a web browser instead of the Windows desktop app, metrics and actions run in clearly labeled Sample Preview mode so you can explore the interface safely without touching your computer.',
        mechanism:
          'Real powercfg, registry, WMI, Task Scheduler, and System Tray operations execute exclusively inside the Windows Electron desktop runtime.',
        reversibility: 'Sample mode makes zero changes to your operating system.',
      },
    ],
  },
];

const TESTER_BUILD_COMMANDS = [
  {
    id: 'cd-install',
    label: '1. Open CorePulse folder & install dependencies',
    command: 'cd CorePulse\nnpm install',
    note: 'Run in PowerShell on Windows 10/11 (x64) with Node.js LTS installed.',
  },
  {
    id: 'build-exe',
    label: '2. Compile Windows Installer (NSIS) & Portable .EXE',
    command: 'npm run build:exe',
    note: 'Generates icons, builds the React bundle, and packages both executables into CorePulse\\release\\ (requests Administrator on launch).',
  },
  {
    id: 'build-msix',
    label: 'Optional — Compile Microsoft Store Package (.appx)',
    command: 'npm run build:msix',
    note: 'Outputs an asInvoker .appx package in CorePulse\\release\\ for Store testing or Partner Center upload.',
  },
];

export function HelpWorkspace({ onSelectSection }: HelpWorkspaceProps) {
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const topic of HELP_TOPICS) {
      initial[topic.id] = true;
    }
    return initial;
  });

  const handleCopyCommand = async (id: string, command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 2000);
    } catch {
      // Clipboard API unavailable in restricted iframe contexts
    }
  };

  const normalizedQuery = query.trim().toLowerCase();

  const filteredTopics = useMemo(() => {
    if (!normalizedQuery) return HELP_TOPICS;
    return HELP_TOPICS.filter((topic) => {
      if (
        topic.title.toLowerCase().includes(normalizedQuery) ||
        topic.summary.toLowerCase().includes(normalizedQuery) ||
        topic.elevationNote.toLowerCase().includes(normalizedQuery) ||
        topic.keywords.some((k) => k.toLowerCase().includes(normalizedQuery))
      ) {
        return true;
      }
      return topic.details.some(
        (d) =>
          d.label.toLowerCase().includes(normalizedQuery) ||
          d.meaning.toLowerCase().includes(normalizedQuery) ||
          d.mechanism.toLowerCase().includes(normalizedQuery) ||
          d.reversibility.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [normalizedQuery]);

  const toggleTopic = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const setAllExpanded = (expanded: boolean) => {
    const next: Record<string, boolean> = {};
    for (const topic of HELP_TOPICS) {
      next[topic.id] = expanded;
    }
    setExpandedIds(next);
  };

  const jumpToTopic = (id: string) => {
    setQuery('');
    setExpandedIds((prev) => ({ ...prev, [id]: true }));
    window.requestAnimationFrame(() => {
      document.getElementById(`help-topic-${id}`)?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    });
  };

  return (
    <div className="space-y-5">
      {/* Note to Testers: Compiling the Windows Installer & EXE */}
      <section
        id="help-topic-tester-build"
        className="scroll-mt-24 rounded-xl border border-[#38BDF8]/30 bg-[#141923] overflow-hidden"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#38BDF8]/35 bg-[#38BDF8]/12 text-[#7DD3FC]">
              <Terminal className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-white">
                Note for Testers: How to Compile the Windows Installer &amp; .EXE
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-[#9CA7B8]">
                This published web link runs in <strong className="text-[#FDE68A]">Sample Preview Mode</strong>. To test real Windows scans, activity profiles, System Tray controls, and scheduled tasks, compile the desktop executables on a Windows 10/11 PC using the steps below.
              </p>
            </div>
          </div>
          <span className="font-mono text-[11px] text-[#7DD3FC] whitespace-nowrap shrink-0">
            Windows 10/11 x64 · Node.js LTS
          </span>
        </div>

        <div className="divide-y divide-white/[0.06] px-5">
          {TESTER_BUILD_COMMANDS.map((item) => (
            <div key={item.id} className="py-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-white">{item.label}</div>
                <button
                  type="button"
                  onClick={() => handleCopyCommand(item.id, item.command)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors hover:bg-white/[0.08] hover:text-white"
                >
                  {copiedId === item.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#34D399]" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy
                    </>
                  )}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-white/[0.07] bg-[#0E1117] px-3.5 py-2.5 font-mono text-xs text-[#E2E8F0]">
                {item.command}
              </pre>
              <p className="text-[11px] text-[#8B95A5]">{item.note}</p>
            </div>
          ))}
        </div>

        <div className="border-t border-white/[0.07] bg-[#11141B] px-5 py-3 text-[11px] leading-relaxed text-[#94A3B8] space-y-1">
          <div>
            <strong className="text-[#CBD5E1]">Output files in CorePulse\release\:</strong>{' '}
            <span className="font-mono text-[#CBD5E1]">CorePulse Smart Performance Setup 1.0.0.exe</span> (NSIS installer with Desktop &amp; Start Menu shortcuts) and{' '}
            <span className="font-mono text-[#CBD5E1]">CorePulse-Smart-Performance-Portable.exe</span> (single portable executable, no install required).
          </div>
          <div>
            <strong className="text-[#CBD5E1]">Tester tips:</strong> Run <span className="font-mono text-[#CBD5E1]">npm test</span> in <span className="font-mono text-[#CBD5E1]">CorePulse\</span> to run the unit test suite. Local builds are unsigned, so Windows SmartScreen may show an &ldquo;Unknown publisher&rdquo; prompt—choose <em>More info → Run anyway</em> only for builds you compiled yourself.
          </div>
        </div>
      </section>

      {/* Search & Quick Section Directory */}
      <section className="rounded-xl border border-white/[0.08] bg-[#161920] divide-y divide-white/[0.07]">
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-white">
              How CorePulse Works — Feature Reference
            </h2>
            <p className="mt-0.5 text-xs text-[#8B95A5]">
              Plain-language breakdown of every tool, the exact Windows mechanism it uses, and whether changes can be undone.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAllExpanded(true)}
              className="cursor-pointer rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              Expand All
            </button>
            <button
              type="button"
              onClick={() => setAllExpanded(false)}
              className="cursor-pointer rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              Collapse All
            </button>
          </div>
        </div>

        <div className="px-5 py-3.5 space-y-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#647084]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search any function or Windows setting (e.g., baseline, tray, recycle bin, Game Mode, StartupApproved)..."
              aria-label="Search CorePulse help topics"
              className="w-full rounded-lg border border-white/10 bg-[#11141B] py-2 pl-9 pr-9 text-xs text-white placeholder-[#647084] focus:border-[#38BDF8] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear help search"
                className="cursor-pointer absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#788395] hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Clean inline jump index (zero pill clutter) */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[#8B95A5]">
            <span className="font-mono text-[11px] uppercase tracking-wide text-[#647084]">
              Jump to:
            </span>
            {HELP_TOPICS.map((topic, idx) => (
              <span key={topic.id} className="inline-flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => jumpToTopic(topic.id)}
                  className="cursor-pointer text-[#9CA7B8] transition-colors hover:text-[#7DD3FC]"
                >
                  {topic.title.split(' (')[0]}
                </button>
                {idx < HELP_TOPICS.length - 1 && (
                  <span className="text-[#3A4352]" aria-hidden="true">
                    ·
                  </span>
                )}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Feature Guide Sections */}
      {filteredTopics.length === 0 ? (
        <section className="rounded-xl border border-white/[0.08] bg-[#161920] px-6 py-10 text-center">
          <p className="text-sm font-medium text-white">
            No help entries matched &ldquo;{query}&rdquo;.
          </p>
          <p className="mt-1 text-xs text-[#8B95A5]">
            Try searching for profiles, baseline, tray, temp, startup, battery, or administrator.
          </p>
          <button
            type="button"
            onClick={() => setQuery('')}
            className="mt-4 cursor-pointer rounded-lg border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-white/[0.08] hover:text-white"
          >
            Show All Topics
          </button>
        </section>
      ) : (
        <div className="space-y-4">
          {filteredTopics.map((topic) => {
            const Icon = topic.icon;
            const isExpanded = normalizedQuery ? true : Boolean(expandedIds[topic.id]);

            return (
              <section
                key={topic.id}
                id={`help-topic-${topic.id}`}
                className="scroll-mt-24 rounded-xl border border-white/[0.08] bg-[#161920] overflow-hidden"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
                  <button
                    type="button"
                    onClick={() => toggleTopic(topic.id)}
                    aria-expanded={isExpanded}
                    className="flex flex-1 cursor-pointer items-start gap-3 text-left min-w-0"
                  >
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-[#7DD3FC]">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-display text-sm font-semibold text-white">
                          {topic.title}
                        </h3>
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4 shrink-0 text-[#647084]" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-4 w-4 shrink-0 text-[#647084]" aria-hidden="true" />
                        )}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#9CA7B8]">
                        {topic.summary}
                      </p>
                      <p className="mt-1.5 font-mono text-[11px] text-[#788395]">
                        {topic.elevationNote}
                      </p>
                    </div>
                  </button>

                  {topic.targetSection && topic.targetLabel && (
                    <button
                      type="button"
                      onClick={() => onSelectSection(topic.targetSection!)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors hover:border-[#38BDF8]/40 hover:bg-[#38BDF8]/10 hover:text-[#7DD3FC]"
                    >
                      {topic.targetLabel}
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {isExpanded && (
                  <div className="border-t border-white/[0.07] bg-[#11141B] divide-y divide-white/[0.06] px-5">
                    {topic.details.map((detail) => (
                      <div
                        key={detail.label}
                        className="grid grid-cols-1 gap-3 py-4 lg:grid-cols-12"
                      >
                        <div className="lg:col-span-3">
                          <div className="font-display text-xs font-semibold text-white">
                            {detail.label}
                          </div>
                        </div>
                        <div className="space-y-2 text-xs leading-relaxed lg:col-span-9">
                          <p className="text-[#CBD5E1]">{detail.meaning}</p>
                          <div className="grid grid-cols-1 gap-2 pt-1 text-[11px] sm:grid-cols-2">
                            <div>
                              <span className="font-mono uppercase tracking-wide text-[#7DD3FC]">
                                How Windows Executes It:{' '}
                              </span>
                              <span className="text-[#94A3B8]">{detail.mechanism}</span>
                            </div>
                            <div>
                              <span className="font-mono uppercase tracking-wide text-[#34D399]">
                                Reversibility:{' '}
                              </span>
                              <span className="text-[#94A3B8]">{detail.reversibility}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
