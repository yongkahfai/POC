import { useState } from 'react';
import { HeroDiagnosticCard } from './components/HeroDiagnosticCard';
import {
  AboutPrivacyModal,
  ScanHistoryDrawer,
  ToastBanner,
} from './components/Overlays';
import { ResultsOverviewTab } from './components/ResultsOverviewTab';
import { SidebarRail } from './components/SidebarRail';
import { SmartUtilityTab } from './components/SmartUtilityTab';
import { TopBar } from './components/TopBar';
import { usePerformanceStore } from './hooks/usePerformanceStore';
import { PrimaryTab } from './types/performance';

export default function App() {
  const [activeTab, setActiveTab] = useState<PrimaryTab>('overview');
  const store = usePerformanceStore();

  const handleStartScan = () => {
    setActiveTab('overview');
    store.startScan();
  };

  return (
    <div id="top" className="min-h-screen bg-[#141416] text-[#F1F3F5]">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        historyCount={store.scanHistory.length}
        onOpenHistory={() => store.setHistoryDrawerOpen(true)}
        onOpenAbout={() => store.setAboutModalOpen(true)}
        scanPhase={store.scanPhase}
        onStartScan={handleStartScan}
      />

      {/* Main 1440px-first two-column Fluent desktop workspace */}
      <main className="mx-auto max-w-[1360px] px-6 py-6">
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Left Primary Workspace (~68% width / 8 of 12 cols) */}
          <div className="space-y-6 lg:col-span-8">
            <HeroDiagnosticCard
              scanPhase={store.scanPhase}
              scanProgress={store.scanProgress}
              currentScanLabel={store.currentScanLabel}
              filesScanned={store.filesScanned}
              fixProgress={store.fixProgress}
              currentFixLabel={store.currentFixLabel}
              totalUnresolved={store.stats.totalUnresolved}
              totalSelected={store.stats.totalSelected}
              reclaimableMB={store.stats.reclaimableMB}
              lastResolvedSummary={store.lastResolvedSummary}
              onStartScan={handleStartScan}
              onCancelScan={store.cancelScan}
              onRunRepair={() => store.runRepair()}
            />

            {/* Primary Workspace Tabs ("Results & overview" | "Smart Utility") */}
            <section aria-label="Workspace sections">
              <div
                role="tablist"
                aria-label="Primary sections"
                className="flex items-end gap-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'overview'}
                  onClick={() => setActiveTab('overview')}
                  className={`cursor-pointer relative rounded-t-lg px-5 py-3 font-display text-sm font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#9CC7FF] ${
                    activeTab === 'overview'
                      ? 'bg-[#1E1F23] text-[#9CC7FF]'
                      : 'text-[#A1A8B3] hover:text-white'
                  }`}
                >
                  Results &amp; overview
                  {activeTab === 'overview' && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-[2.5px] bg-[#9CC7FF]"
                    />
                  )}
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'utility'}
                  onClick={() => setActiveTab('utility')}
                  className={`cursor-pointer relative rounded-t-lg px-5 py-3 font-display text-sm font-semibold whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#9CC7FF] ${
                    activeTab === 'utility'
                      ? 'bg-[#1E1F23] text-[#9CC7FF]'
                      : 'text-[#A1A8B3] hover:text-white'
                  }`}
                >
                  Smart Utility
                  {activeTab === 'utility' && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-[2.5px] bg-[#9CC7FF]"
                    />
                  )}
                </button>
              </div>

              {activeTab === 'overview' ? (
                <ResultsOverviewTab
                  scanPhase={store.scanPhase}
                  modules={store.modules}
                  scannedModulesCount={store.scannedModulesCount}
                  byCategoryCounts={store.stats.byCategory}
                  onToggleFinding={store.toggleFindingSelection}
                  onFixSingleModule={(ids) => store.runRepair(ids)}
                />
              ) : (
                <SmartUtilityTab
                  startupApps={store.startupApps}
                  onToggleStartupApp={store.toggleStartupApp}
                  diskCategories={store.diskCategories}
                  diskSummary={store.diskSummary}
                  onCleanDiskFolder={store.cleanDiskFolder}
                  onCleanAllTempDisk={store.cleanAllTempDisk}
                  telemetry={store.telemetry}
                  hardwareSpec={store.hardwareSpec}
                  processes={store.processes}
                  monitorPaused={store.monitorPaused}
                  onToggleMonitorPaused={() =>
                    store.setMonitorPaused((prev) => !prev)
                  }
                  onEndProcess={store.endProcess}
                />
              )}
            </section>
          </div>

          {/* Right Sidebar Rail (~32% width / 4 of 12 cols) */}
          <div className="lg:col-span-4">
            <SidebarRail
              scanPhase={store.scanPhase}
              totalUnresolved={store.stats.totalUnresolved}
              reclaimableMB={store.stats.reclaimableMB}
              lastResolvedSummary={store.lastResolvedSummary}
              onStartScan={handleStartScan}
              onRunRepair={() => store.runRepair()}
              onOpenUtility={() => setActiveTab('utility')}
              schedule={store.schedule}
              onUpdateSchedule={store.updateSchedule}
            />
          </div>
        </div>
      </main>

      {/* History Drawer, About Modal, and Notifications */}
      <ScanHistoryDrawer
        open={store.historyDrawerOpen}
        history={store.scanHistory}
        onClose={() => store.setHistoryDrawerOpen(false)}
        onClearHistory={store.clearHistory}
        onRunScanNow={handleStartScan}
      />

      <AboutPrivacyModal
        open={store.aboutModalOpen}
        onClose={() => store.setAboutModalOpen(false)}
      />

      <ToastBanner
        toast={store.toast}
        onDismiss={() => store.setToast(null)}
      />
    </div>
  );
}
