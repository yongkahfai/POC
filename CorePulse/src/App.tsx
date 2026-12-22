import { useState } from 'react';
import { ArrowDownToLine, Info, Loader2, Menu, ShieldAlert } from 'lucide-react';
import { BatteryWorkspace } from './components/BatteryWorkspace';
import { HelpWorkspace } from './components/HelpWorkspace';
import { LiveMonitorWorkspace } from './components/LiveMonitorWorkspace';
import {
  AboutModal,
  ConfirmActionModal,
  HistoryModal,
  ToastStack,
} from './components/Overlays';
import { OverviewWorkspace } from './components/OverviewWorkspace';
import { ProfilesWorkspace } from './components/ProfilesWorkspace';
import { SidebarNav } from './components/SidebarNav';
import { StartupUndoWorkspace } from './components/StartupUndoWorkspace';
import { StorageWorkspace } from './components/StorageWorkspace';
import { useAppStore } from './hooks/useAppStore';
import { WorkspaceSection } from './types/performance';

const SECTION_TITLE: Record<WorkspaceSection, { title: string; subtitle: string }> = {
  overview: {
    title: 'Health Overview',
    subtitle: 'Local Windows diagnostics, verified cleanup, and Task Scheduler automation',
  },
  profiles: {
    title: 'Performance Profiles',
    subtitle: 'Six customizable Windows activity profiles, one-click baseline restore, and tray switching',
  },
  battery: {
    title: 'Battery Health',
    subtitle: 'WMI laptop battery wear, capacity, and cycle telemetry',
  },
  storage: {
    title: 'Storage & Large File Hunter',
    subtitle: 'Drive C:\\ breakdown and 50 MB+ user folder scanner',
  },
  startup: {
    title: 'Startup & Safe Undo',
    subtitle: 'Native Windows StartupApproved\\Run toggles and restore log',
  },
  monitor: {
    title: 'Live Resource Monitor',
    subtitle: 'Real-time CPU, RAM, physical disk I/O, network, and process controls',
  },
  help: {
    title: 'Help & Feature Guide',
    subtitle: 'How every CorePulse tool works on Windows, what it touches, and how to undo changes',
  },
};

export default function App() {
  const store = useAppStore();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const headerMeta = SECTION_TITLE[store.activeSection];

  return (
    <div className="min-h-screen bg-[#0E1014] text-[#F2F4F8]">
      <SidebarNav
        activeSection={store.activeSection}
        onSelectSection={store.setActiveSection}
        unresolvedIssues={store.stats.totalUnresolved}
        activeProfile={store.activeProfile}
        historyCount={store.history.length + store.scheduledHistory.length}
        undoCount={store.undoLog.filter((u) => u.canUndo && !u.undone).length}
        privilegeStatus={store.privilegeStatus}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenAbout={() => setAboutOpen(true)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="lg:pl-[252px]">
        {/* Top Workspace Bar */}
        <header className="sticky top-0 z-20 border-b border-white/[0.07] bg-[#0E1014]/90 px-4 py-4 backdrop-blur-md sm:px-8">
          <div className="mx-auto flex max-w-[1160px] items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                className="cursor-pointer rounded-lg border border-white/10 bg-[#171A21] p-2 text-[#CBD5E1] hover:bg-[#1E222B] hover:text-white lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <h1 className="font-display text-base font-semibold text-white truncate sm:text-lg">
                  {headerMeta.title}
                </h1>
                <p className="hidden text-xs text-[#8B95A5] truncate sm:block">
                  {headerMeta.subtitle}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {store.isDesktop && (
                <button
                  type="button"
                  onClick={store.minimizeToTray}
                  title="Minimize CorePulse to the Windows System Tray"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-[#171A21] px-2.5 py-1.5 text-xs font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors hover:bg-[#1E222B] hover:text-white"
                >
                  <ArrowDownToLine className="h-3.5 w-3.5 text-[#7DD3FC]" aria-hidden="true" />
                  Tray
                </button>
              )}
              <div className="hidden font-mono text-xs text-[#788395] sm:block shrink-0">
                {store.hardwareSpec.hostname}
              </div>
            </div>
          </div>
        </header>

        {/* Standard User Elevation Fallback Banner (Desktop Windows without Admin) */}
        {store.privilegeStatus === 'standard' && (
          <div className="border-b border-[#F59E0B]/30 bg-[#231B0F] px-4 py-2.5 sm:px-8">
            <div className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-3 text-xs text-[#FDE68A]">
              <div className="flex items-center gap-2.5 min-w-0">
                <ShieldAlert className="h-4 w-4 shrink-0 text-[#F59E0B]" aria-hidden="true" />
                <span>
                  <strong>Running as Standard User:</strong> System temp cleanup,
                  Windows Defender updates, Task Scheduler changes, and elevated
                  process controls may be restricted until elevated.
                </span>
              </div>
              <button
                type="button"
                disabled={store.relaunchBusy}
                onClick={store.relaunchAsAdmin}
                className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-3 py-1.5 text-xs font-semibold text-[#FEF3C7] whitespace-nowrap shrink-0 transition-colors hover:bg-[#F59E0B]/25 disabled:opacity-50"
              >
                {store.relaunchBusy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Requesting UAC...
                  </>
                ) : (
                  'Restart as Administrator'
                )}
              </button>
            </div>
          </div>
        )}

        {/* Explicit Sample Preview Mode Banner in Browser Preview */}
        {store.privilegeStatus === 'preview' && (
          <div className="border-b border-[#F59E0B]/25 bg-[#201A10] px-4 py-2.5 sm:px-8">
            <div className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-3 text-xs text-[#FDE68A]">
              <div className="flex items-center gap-2.5 min-w-0">
                <Info className="h-4 w-4 shrink-0 text-[#F59E0B]" aria-hidden="true" />
                <span>
                  <strong>Sample Preview Mode (Browser):</strong> Data shown here is
                  sample only and does not touch your PC. To test real Windows
                  diagnostics, compile the installer or portable{' '}
                  <span className="font-mono">.exe</span> via{' '}
                  <span className="font-mono">cd CorePulse &amp;&amp; npm run build:exe</span>.
                </span>
              </div>
              <button
                type="button"
                onClick={() => store.setActiveSection('help')}
                className="cursor-pointer rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/15 px-3 py-1.5 text-xs font-semibold text-[#FEF3C7] whitespace-nowrap shrink-0 transition-colors hover:bg-[#F59E0B]/25"
              >
                Tester Build Guide
              </button>
            </div>
          </div>
        )}

        {/* Active Workspace Canvas */}
        <main className="mx-auto max-w-[1160px] px-4 py-6 sm:px-8 sm:py-7">
          {store.activeSection === 'overview' && (
            <OverviewWorkspace
              isDesktop={store.isDesktop}
              scanPhase={store.scanPhase}
              scanProgress={store.scanProgress}
              currentScanLabel={store.currentScanLabel}
              filesScanned={store.filesScanned}
              fixProgress={store.fixProgress}
              currentFixLabel={store.currentFixLabel}
              modules={store.modules}
              stats={store.stats}
              lastResolvedSummary={store.lastResolvedSummary}
              proofMetrics={store.proofMetrics}
              schedule={store.schedule}
              scheduleBusy={store.scheduleBusy}
              scheduledHistory={store.scheduledHistory}
              hostname={store.hardwareSpec.hostname}
              onStartScan={store.startScan}
              onCancelScan={store.cancelScan}
              onRunRepair={store.requestRepair}
              onToggleFinding={store.toggleFinding}
              onUpdateSchedule={store.updateSchedule}
            />
          )}

          {store.activeSection === 'profiles' && (
            <ProfilesWorkspace
              isDesktop={store.isDesktop}
              activeProfile={store.activeProfile}
              activeProfileLabel={store.activeProfileLabel}
              profileApplying={store.profileApplying}
              profileBaselineRestoring={store.profileBaselineRestoring}
              profileStateRefreshing={store.profileStateRefreshing}
              profileSystemState={store.profileSystemState}
              profileBaseline={store.profileBaseline}
              customProfileLevers={store.customProfileLevers}
              lastProfileReport={store.lastProfileReport}
              trayPrefs={store.trayPrefs}
              onApplyProfile={store.applyPerformanceProfile}
              onRestoreBaseline={store.restoreProfileBaseline}
              onRefreshState={store.refreshProfileSystemState}
              onUpdateLevers={store.updateProfileLevers}
              onResetLevers={store.resetProfileLevers}
              onUpdateTrayPrefs={store.updateTrayPrefs}
              onMinimizeToTray={store.minimizeToTray}
              onFlushDns={store.flushDnsCache}
              onDismissReport={store.dismissLastProfileReport}
            />
          )}

          {store.activeSection === 'battery' && (
            <BatteryWorkspace
              report={store.batteryReport}
              loading={store.batteryLoading}
              onRefresh={store.refreshBatteryHealth}
            />
          )}

          {store.activeSection === 'storage' && (
            <StorageWorkspace
              diskCategories={store.diskCategories}
              diskSummary={store.diskSummary}
              largeFiles={store.largeFiles}
              largeFilesScanning={store.largeFilesScanning}
              onCleanDiskFolder={store.requestCleanDiskFolder}
              onCleanAllTempDisk={store.requestCleanAllTempDisk}
              onScanLargeFiles={store.scanLargeFiles}
              onTrashLargeFile={store.trashLargeFile}
              onRevealLargeFile={store.revealLargeFile}
            />
          )}

          {store.activeSection === 'startup' && (
            <StartupUndoWorkspace
              startupApps={store.startupApps}
              undoLog={store.undoLog}
              onToggleStartupApp={store.toggleStartupApp}
              onUndoAction={store.undoAction}
              onClearUndoLog={store.clearUndoLog}
            />
          )}

          {store.activeSection === 'monitor' && (
            <LiveMonitorWorkspace
              telemetry={store.telemetry}
              hardwareSpec={store.hardwareSpec}
              processes={store.processes}
              monitorPaused={store.monitorPaused}
              onToggleMonitorPaused={() => store.setMonitorPaused((p) => !p)}
              onEndProcess={store.requestEndProcess}
            />
          )}

          {store.activeSection === 'help' && (
            <HelpWorkspace onSelectSection={store.setActiveSection} />
          )}
        </main>
      </div>

      <ConfirmActionModal
        confirmation={store.pendingConfirmation}
        onConfirm={store.confirmPendingAction}
        onCancel={store.cancelPendingAction}
      />

      <HistoryModal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        history={store.history}
        scheduledHistory={store.scheduledHistory}
      />

      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />

      <ToastStack toasts={store.toasts} onDismiss={store.dismissToast} />
    </div>
  );
}
