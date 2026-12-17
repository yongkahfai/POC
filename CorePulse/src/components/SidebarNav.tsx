import {
  Activity,
  BatteryCharging,
  Clock,
  HardDrive,
  HelpCircle,
  Info,
  RotateCcw,
  ShieldCheck,
  Sliders,
  X,
} from 'lucide-react';
import { APP_ICON_SRC } from '../data/diagnosticsData';
import {
  PerformanceProfileId,
  PrivilegeStatus,
  WorkspaceSection,
} from '../types/performance';

interface SidebarNavProps {
  activeSection: WorkspaceSection;
  onSelectSection: (section: WorkspaceSection) => void;
  unresolvedIssues: number;
  activeProfile: PerformanceProfileId | null;
  historyCount: number;
  undoCount: number;
  privilegeStatus: PrivilegeStatus;
  onOpenHistory: () => void;
  onOpenAbout: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{
  id: WorkspaceSection;
  label: string;
  subtitle: string;
  icon: typeof ShieldCheck;
}> = [
  {
    id: 'overview',
    label: 'Health Overview',
    subtitle: 'Diagnostics & Proof',
    icon: ShieldCheck,
  },
  {
    id: 'profiles',
    label: 'Performance Profiles',
    subtitle: '6 Activity Modes & Tray',
    icon: Sliders,
  },
  {
    id: 'battery',
    label: 'Battery Health',
    subtitle: 'Wear & Cycle Report',
    icon: BatteryCharging,
  },
  {
    id: 'storage',
    label: 'Storage & Hunter',
    subtitle: 'Drive C: & Large Files',
    icon: HardDrive,
  },
  {
    id: 'startup',
    label: 'Startup & Undo',
    subtitle: 'StartupApproved & Undo',
    icon: RotateCcw,
  },
  {
    id: 'monitor',
    label: 'Live Monitor',
    subtitle: 'CPU, RAM & Processes',
    icon: Activity,
  },
  {
    id: 'help',
    label: 'Help & Guide',
    subtitle: 'How Every Feature Works',
    icon: HelpCircle,
  },
];

const PROFILE_LABEL: Record<PerformanceProfileId, string> = {
  work: 'Work',
  gaming: 'Gaming',
  movie: 'Movie',
  design: 'Design',
  coding: 'Coding',
  battery: 'Battery',
};

export function SidebarNav({
  activeSection,
  onSelectSection,
  unresolvedIssues,
  activeProfile,
  historyCount,
  undoCount,
  privilegeStatus,
  onOpenHistory,
  onOpenAbout,
  mobileOpen,
  onCloseMobile,
}: SidebarNavProps) {
  const navContent = (
    <div className="flex h-full flex-col bg-[#12151B] border-r border-white/[0.08]">
      {/* Brand Lockup */}
      <div className="flex items-center justify-between gap-3 px-5 py-5 border-b border-white/[0.07]">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={APP_ICON_SRC}
            alt="CorePulse Smart Performance"
            referrerPolicy="no-referrer"
            className="h-9 w-9 rounded-lg border border-white/15 object-cover shrink-0"
          />
          <div className="min-w-0">
            <div className="font-display text-sm font-bold text-white truncate">
              CorePulse
            </div>
            <div className="text-[11px] text-[#8B95A5] truncate">
              Smart Performance
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="cursor-pointer rounded-md p-1.5 text-[#94A3B8] hover:bg-white/10 hover:text-white lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Primary Workspaces */}
      <nav
        aria-label="Primary workspaces"
        className="flex-1 overflow-y-auto px-3 py-4 space-y-1"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          let metaText: string | null = null;
          let metaTone = 'text-[#8B95A5]';

          if (item.id === 'overview' && unresolvedIssues > 0) {
            metaText = String(unresolvedIssues);
            metaTone = 'text-[#FBBF24]';
          } else if (item.id === 'profiles') {
            metaText = activeProfile ? PROFILE_LABEL[activeProfile] : '—';
            metaTone = activeProfile ? 'text-[#7DD3FC]' : 'text-[#788395]';
          } else if (item.id === 'startup' && undoCount > 0) {
            metaText = String(undoCount);
            metaTone = 'text-[#7DD3FC]';
          }

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                onCloseMobile();
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`group relative flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-3 py-2.5 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#7DD3FC] ${
                isActive
                  ? 'bg-[#1D222D] text-white'
                  : 'text-[#9CA7B8] hover:bg-white/[0.04] hover:text-white'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-[#7DD3FC]"
                />
              )}
              <div className="flex items-center gap-3 min-w-0">
                <Icon
                  className={`h-[18px] w-[18px] shrink-0 transition-colors ${
                    isActive
                      ? 'text-[#7DD3FC]'
                      : 'text-[#7E8899] group-hover:text-[#CBD5E1]'
                  }`}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="font-display text-[13px] font-semibold leading-tight truncate">
                    {item.label}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#788395] truncate">
                    {item.subtitle}
                  </div>
                </div>
              </div>
              {metaText && (
                <span
                  className={`font-mono text-[11px] font-medium tabular-nums shrink-0 ${metaTone}`}
                >
                  {metaText}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom Utility Links */}
      <div className="border-t border-white/[0.07] p-3 space-y-1">
        <button
          type="button"
          onClick={() => {
            onOpenHistory();
            onCloseMobile();
          }}
          className="flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-xs font-medium text-[#9CA7B8] transition-colors hover:bg-white/[0.04] hover:text-white"
        >
          <span className="inline-flex items-center gap-2.5 whitespace-nowrap">
            <Clock className="h-4 w-4 text-[#7E8899]" aria-hidden="true" />
            Scan History
          </span>
          {historyCount > 0 && (
            <span className="font-mono text-[11px] text-[#7DD3FC] tabular-nums">
              {historyCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenAbout();
            onCloseMobile();
          }}
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-[#9CA7B8] transition-colors hover:bg-white/[0.04] hover:text-white whitespace-nowrap"
        >
          <Info className="h-4 w-4 text-[#7E8899]" aria-hidden="true" />
          About &amp; Privacy
        </button>

        <div className="px-3 pt-2 pb-1 text-[11px] text-[#647084]">
          {privilegeStatus === 'administrator'
            ? 'Administrator · Offline Engine'
            : privilegeStatus === 'standard'
              ? 'Standard User · Limited Mode'
              : 'Browser Sample Preview Mode'}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-[252px]">
        {navContent}
      </aside>

      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-black/65 backdrop-blur-xs lg:hidden"
          onClick={onCloseMobile}
        >
          <div
            className="h-full w-[268px] max-w-[82vw]"
            onClick={(e) => e.stopPropagation()}
          >
            {navContent}
          </div>
        </div>
      )}
    </>
  );
}
