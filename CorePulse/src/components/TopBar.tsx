import { PrimaryTab, ScanPhase } from '../types/performance';

interface TopBarProps {
  activeTab: PrimaryTab;
  onSelectTab: (tab: PrimaryTab) => void;
  historyCount: number;
  onOpenHistory: () => void;
  onOpenAbout: () => void;
  scanPhase: ScanPhase;
  onStartScan: () => void;
}

export function TopBar({
  activeTab,
  onSelectTab,
  historyCount,
  onOpenHistory,
  onOpenAbout,
  scanPhase,
  onStartScan,
}: TopBarProps) {
  const isBusy = scanPhase === 'scanning' || scanPhase === 'fixing';

  return (
    <header className="w-full border-b border-white/[0.07] bg-[#141416]">
      <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-8 px-6 py-4">
        {/* Zone 1: Single-line brand wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('overview');
          }}
          className="font-display text-[17px] font-semibold tracking-tight text-[#F3F4F6] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#9CC7FF] rounded"
        >
          CorePulse Smart Performance
        </a>

        {/* Zone 2: Concise single-line navigation links */}
        <nav
          aria-label="Primary navigation"
          className="hidden sm:flex items-center gap-7 text-sm font-medium text-[#A1A8B3]"
        >
          <button
            type="button"
            onClick={() => onSelectTab('overview')}
            className={`cursor-pointer whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#9CC7FF] rounded ${
              activeTab === 'overview' ? 'text-white' : ''
            }`}
          >
            Overview
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('utility')}
            className={`cursor-pointer whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#9CC7FF] rounded ${
              activeTab === 'utility' ? 'text-white' : ''
            }`}
          >
            Smart Utility
          </button>
          <button
            type="button"
            onClick={onOpenHistory}
            className="cursor-pointer whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#9CC7FF] rounded tabular-nums"
          >
            {historyCount > 0 ? `Scan History · ${historyCount}` : 'Scan History'}
          </button>
          <button
            type="button"
            onClick={onOpenAbout}
            className="cursor-pointer whitespace-nowrap shrink-0 transition-colors duration-150 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#9CC7FF] rounded"
          >
            About
          </button>
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="shrink-0">
          <button
            type="button"
            disabled={isBusy}
            onClick={onStartScan}
            className={`rounded-full px-5 py-2 text-sm font-semibold whitespace-nowrap shrink-0 transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9CC7FF] ${
              isBusy
                ? 'cursor-not-allowed bg-[#313540] text-[#94A3B8]'
                : 'cursor-pointer bg-[#9CC7FF] text-[#0F172A] hover:bg-[#B4D5FF] active:scale-[0.98]'
            }`}
          >
            {scanPhase === 'scanning'
              ? 'Scanning...'
              : scanPhase === 'fixing'
                ? 'Repairing...'
                : 'Scan now'}
          </button>
        </div>
      </div>
    </header>
  );
}
