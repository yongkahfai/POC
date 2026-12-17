import { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  HardDrive,
  MemoryStick,
  Network,
  Pause,
  Play,
  Power,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  ActiveProcess,
  DiskCategory,
  StartupApp,
  StartupImpact,
  TelemetryPoint,
  UtilitySubTab,
} from '../types/performance';

interface SmartUtilityTabProps {
  startupApps: StartupApp[];
  onToggleStartupApp: (appId: string) => void;
  diskCategories: DiskCategory[];
  diskSummary: {
    totalGB: number;
    usedGB: number;
    freeGB: number;
    cleanableGB: number;
  };
  onCleanDiskFolder: (categoryId: string, folderId: string) => void;
  onCleanAllTempDisk: () => void;
  telemetry: TelemetryPoint[];
  hardwareSpec: {
    cpuSummary: string;
    totalMemGB: number;
    hostname: string;
  };
  processes: ActiveProcess[];
  monitorPaused: boolean;
  onToggleMonitorPaused: () => void;
  onEndProcess: (processId: string) => void;
}

function impactTextColor(impact: StartupImpact): string {
  switch (impact) {
    case 'High':
      return 'text-[#F87171]';
    case 'Medium':
      return 'text-[#FBBF24]';
    case 'Low':
      return 'text-[#4ADE80]';
  }
}

interface SparklineCardProps {
  title: string;
  valueLabel: string;
  subLabel: string;
  values: number[];
  maxVal: number;
  strokeColor: string;
  icon: React.ReactNode;
}

function SparklineCard({
  title,
  valueLabel,
  subLabel,
  values,
  maxVal,
  strokeColor,
  icon,
}: SparklineCardProps) {
  const width = 260;
  const height = 64;

  const { linePath, areaPath } = useMemo(() => {
    if (values.length === 0) return { linePath: '', areaPath: '' };
    const stepX = width / Math.max(1, values.length - 1);
    const coords = values.map((v, idx) => {
      const clamped = Math.max(0, Math.min(maxVal, v));
      const x = idx * stepX;
      const y = height - 4 - (clamped / maxVal) * (height - 10);
      return [x, y] as const;
    });

    const line = coords
      .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(' ');
    const area = `${line} L${width},${height} L0,${height} Z`;
    return { linePath: line, areaPath: area };
  }, [values, maxVal]);

  return (
    <div className="rounded-lg border border-white/15 bg-[#191A1E] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-[#A1A8B3]">
          {icon}
          <span>{title}</span>
        </div>
        <span className="font-mono text-base font-semibold text-white tabular-nums">
          {valueLabel}
        </span>
      </div>

      <div className="mt-3">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-16 w-full overflow-visible"
          role="img"
          aria-label={`${title} live usage chart showing ${valueLabel}`}
        >
          <line
            x1="0"
            y1={height / 2}
            x2={width}
            y2={height / 2}
            stroke="rgba(255,255,255,0.06)"
            strokeDasharray="3 3"
          />
          {areaPath && (
            <path d={areaPath} fill={strokeColor} fillOpacity="0.14" />
          )}
          {linePath && (
            <path
              d={linePath}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}
        </svg>
      </div>

      <div className="mt-1.5 text-[11px] font-mono text-[#8B93A1] tabular-nums">
        {subLabel}
      </div>
    </div>
  );
}

export function SmartUtilityTab({
  startupApps,
  onToggleStartupApp,
  diskCategories,
  diskSummary,
  onCleanDiskFolder,
  onCleanAllTempDisk,
  telemetry,
  hardwareSpec,
  processes,
  monitorPaused,
  onToggleMonitorPaused,
  onEndProcess,
}: SmartUtilityTabProps) {
  const [activeSubTab, setActiveSubTab] = useState<UtilitySubTab>('startup');
  const [startupSearch, setStartupSearch] = useState('');
  const [impactFilter, setImpactFilter] = useState<'All' | StartupImpact>('All');
  const [selectedDiskCatId, setSelectedDiskCatId] = useState<string>('disk-temp');

  // Startup computed stats
  const startupMetrics = useMemo(() => {
    const enabledApps = startupApps.filter((a) => a.enabled);
    const disabledApps = startupApps.filter((a) => !a.enabled);
    const activeDelay = enabledApps.reduce((s, a) => s + a.delaySeconds, 0);
    const savedDelay = disabledApps.reduce((s, a) => s + a.delaySeconds, 0);
    return {
      enabledCount: enabledApps.length,
      totalCount: startupApps.length,
      activeDelay,
      savedDelay,
    };
  }, [startupApps]);

  const filteredStartupApps = useMemo(() => {
    const q = startupSearch.trim().toLowerCase();
    return startupApps.filter((app) => {
      const matchesImpact =
        impactFilter === 'All' || app.impact === impactFilter;
      const matchesQuery =
        q === '' ||
        app.name.toLowerCase().includes(q) ||
        app.publisher.toLowerCase().includes(q) ||
        app.category.toLowerCase().includes(q);
      return matchesImpact && matchesQuery;
    });
  }, [startupApps, startupSearch, impactFilter]);

  const selectedDiskCategory = useMemo(
    () =>
      diskCategories.find((c) => c.id === selectedDiskCatId) ?? diskCategories[0],
    [diskCategories, selectedDiskCatId]
  );

  const latestTelemetry = telemetry[telemetry.length - 1];

  return (
    <div className="rounded-b-xl rounded-tr-xl border border-white/[0.08] bg-[#1E1F23] p-6">
      {/* Header + Segmented Tool Switcher */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-semibold text-white">
            Smart Utility Workbench
          </h2>
          <p className="mt-1 text-sm text-[#A1A8B3]">
            Fine-tune Windows startup boot times, reclaim Drive C:\ storage, and
            inspect live hardware load.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Smart Utility tools"
          className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#15161A] p-1 self-start shrink-0"
        >
          {(
            [
              { id: 'startup', label: 'Startup Manager', icon: Power },
              { id: 'disk', label: 'Disk Analyzer', icon: HardDrive },
              { id: 'monitor', label: 'Live Monitor', icon: Activity },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = activeSubTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveSubTab(id)}
                className={`cursor-pointer inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#9CC7FF] ${
                  active
                    ? 'bg-[#1E4FBD] text-white'
                    : 'text-[#A1A8B3] hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TOOL 1: STARTUP MANAGER */}
      {activeSubTab === 'startup' && (
        <div className="mt-6 space-y-5">
          {/* Summary strip — clean unboxed metrics with hairline dividers */}
          <div className="grid grid-cols-1 divide-y divide-white/10 rounded-lg border border-white/15 bg-[#191A1E] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="px-4 py-3.5">
              <div className="text-xs text-[#A1A8B3]">Enabled at sign-in</div>
              <div className="mt-1 font-mono text-lg font-semibold text-white tabular-nums">
                {startupMetrics.enabledCount} / {startupMetrics.totalCount} apps
              </div>
            </div>
            <div className="px-4 py-3.5">
              <div className="text-xs text-[#A1A8B3]">Estimated startup load</div>
              <div className="mt-1 font-mono text-lg font-semibold text-white tabular-nums">
                +{startupMetrics.activeDelay.toFixed(1)}s
              </div>
            </div>
            <div className="px-4 py-3.5">
              <div className="text-xs text-[#A1A8B3]">Boot time saved</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#4ADE80] tabular-nums">
                {startupMetrics.savedDelay.toFixed(1)}s faster
              </div>
            </div>
          </div>

          {/* Search & Impact Filter Toolbar */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-sm">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8B93A1]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={startupSearch}
                onChange={(e) => setStartupSearch(e.target.value)}
                placeholder="Filter startup apps or publishers..."
                className="w-full rounded-lg border border-white/15 bg-[#16171B] py-2 pl-9 pr-3 text-sm text-white placeholder-[#7C8594] focus:border-[#9CC7FF] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-[#16171B] p-1 self-start">
              {(['All', 'High', 'Medium', 'Low'] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => setImpactFilter(level)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                    impactFilter === level
                      ? 'bg-[#2A2D34] text-white'
                      : 'text-[#A1A8B3] hover:text-white'
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>
          </div>

          {/* High-Density Startup Table */}
          <div className="overflow-x-auto rounded-lg border border-white/15 bg-[#191A1E]">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-xs font-medium text-[#8B93A1]">
                  <th className="px-4 py-3">Application</th>
                  <th className="px-4 py-3">Impact</th>
                  <th className="px-4 py-3 text-right">Boot Delay</th>
                  <th className="px-4 py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.08] text-sm">
                {filteredStartupApps.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="px-4 py-8 text-center text-sm text-[#8B93A1]"
                    >
                      No startup entries match your filter.
                    </td>
                  </tr>
                ) : (
                  filteredStartupApps.map((app) => (
                    <tr
                      key={app.id}
                      className="transition-colors hover:bg-white/[0.025]"
                    >
                      <td className="px-4 py-3">
                        <div className="font-medium text-white">{app.name}</div>
                        <div className="text-xs text-[#8B93A1]">
                          {app.publisher} · {app.category}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`text-xs font-medium ${impactTextColor(
                            app.impact
                          )}`}
                        >
                          {app.impact} impact
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-[#CBD5E1] tabular-nums whitespace-nowrap">
                        {app.enabled ? `+${app.delaySeconds.toFixed(1)}s` : '0.0s'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={app.enabled}
                          aria-label={`Toggle ${app.name} at startup`}
                          onClick={() => onToggleStartupApp(app.id)}
                          className={`cursor-pointer relative inline-flex h-5 w-10 items-center rounded-full transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9CC7FF] ${
                            app.enabled ? 'bg-[#9CC7FF]' : 'bg-[#3A3D46]'
                          }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 rounded-full transition-transform duration-150 ${
                              app.enabled
                                ? 'translate-x-5 bg-[#0F172A]'
                                : 'translate-x-1 bg-[#D1D5DB]'
                            }`}
                          />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TOOL 2: DISK ANALYZER */}
      {activeSubTab === 'disk' && (
        <div className="mt-6 space-y-5">
          {/* Drive C:\ Overview & Segmented Capacity Bar */}
          <div className="rounded-lg border border-white/15 bg-[#191A1E] p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 font-display text-sm font-semibold text-white">
                  <HardDrive className="h-4 w-4 text-[#9CC7FF]" />
                  <span>Local Disk (C:\) · NVMe SSD</span>
                </div>
                <div className="mt-1 font-mono text-xs text-[#A1A8B3] tabular-nums">
                  {diskSummary.usedGB.toFixed(1)} GB used ·{' '}
                  {diskSummary.freeGB.toFixed(1)} GB free of{' '}
                  {diskSummary.totalGB} GB
                </div>
              </div>

              {diskSummary.cleanableGB > 0 ? (
                <button
                  type="button"
                  onClick={onCleanAllTempDisk}
                  className="cursor-pointer inline-flex items-center gap-1.5 rounded-full bg-[#9CC7FF] px-4 py-2 text-xs font-semibold text-[#0F172A] whitespace-nowrap self-start sm:self-auto transition-colors hover:bg-[#B4D5FF] tabular-nums"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clean {diskSummary.cleanableGB.toFixed(1)} GB temp files
                </button>
              ) : (
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4ADE80]">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Temporary caches clean</span>
                </div>
              )}
            </div>

            {/* Segmented Storage Bar */}
            <div
              className="mt-4 flex h-3.5 w-full overflow-hidden rounded-full bg-[#2A2D34]"
              role="img"
              aria-label={`Drive C usage: ${diskSummary.usedGB} GB of ${diskSummary.totalGB} GB used`}
            >
              {diskCategories.map((cat) => {
                const widthPct = (cat.sizeGB / diskSummary.totalGB) * 100;
                if (widthPct <= 0) return null;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    title={`${cat.name}: ${cat.sizeGB.toFixed(1)} GB`}
                    onClick={() => setSelectedDiskCatId(cat.id)}
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: cat.color,
                    }}
                    className="h-full cursor-pointer transition-opacity hover:opacity-85"
                  />
                );
              })}
            </div>

            {/* Legend */}
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#CBD5E1]">
              {diskCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedDiskCatId(cat.id)}
                  className={`cursor-pointer inline-flex items-center gap-2 transition-colors ${
                    selectedDiskCategory.id === cat.id
                      ? 'text-white font-semibold'
                      : 'text-[#A1A8B3] hover:text-white'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: cat.color }}
                  />
                  <span>{cat.name}</span>
                  <span className="font-mono text-[#8B93A1] tabular-nums">
                    {cat.sizeGB.toFixed(1)} GB
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Selected Category Folder Drilldown */}
          <div className="rounded-lg border border-white/15 bg-[#191A1E] overflow-hidden">
            <div className="border-b border-white/10 px-4 py-3.5">
              <div className="font-display text-sm font-semibold text-white">
                {selectedDiskCategory.name}
              </div>
              <p className="mt-0.5 text-xs text-[#A1A8B3]">
                {selectedDiskCategory.description}
              </p>
            </div>

            <div className="divide-y divide-white/[0.08]">
              {selectedDiskCategory.folders.map((folder) => (
                <div
                  key={folder.id}
                  className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-white">
                      {folder.name}
                    </div>
                    <div className="font-mono text-xs text-[#8B93A1] truncate">
                      {folder.path}
                    </div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0">
                    <span className="font-mono text-sm font-medium text-[#E5E7EB] tabular-nums">
                      {folder.sizeGB.toFixed(1)} GB
                    </span>

                    {folder.cleanable ? (
                      folder.cleaned ? (
                        <span className="inline-flex items-center gap-1 text-xs text-[#4ADE80]">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Cleaned
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            onCleanDiskFolder(selectedDiskCategory.id, folder.id)
                          }
                          className="cursor-pointer rounded-md border border-[#9CC7FF]/35 bg-[#9CC7FF]/10 px-3 py-1.5 text-xs font-semibold text-[#9CC7FF] whitespace-nowrap transition-colors hover:bg-[#9CC7FF]/20"
                        >
                          Clean folder
                        </button>
                      )
                    ) : (
                      <span className="text-xs text-[#8B93A1]">Protected</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TOOL 3: LIVE MONITOR */}
      {activeSubTab === 'monitor' && (
        <div className="mt-6 space-y-5">
          <div className="flex items-center justify-between gap-4">
            <div className="text-xs font-mono text-[#A1A8B3] tabular-nums">
              Sampling interval: 1.0s · Last sample {latestTelemetry?.time ?? '--'}
            </div>
            <button
              type="button"
              onClick={onToggleMonitorPaused}
              className="cursor-pointer inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-[#191A1E] px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap transition-colors hover:bg-[#252830]"
            >
              {monitorPaused ? (
                <>
                  <Play className="h-3.5 w-3.5 text-[#4ADE80]" />
                  <span>Resume live feed</span>
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5 text-[#9CC7FF]" />
                  <span>Pause feed</span>
                </>
              )}
            </button>
          </div>

          {/* 4 Live Metric Sparkline Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SparklineCard
              title="CPU Utilization"
              valueLabel={`${latestTelemetry?.cpu ?? 0}%`}
              subLabel={hardwareSpec.cpuSummary}
              values={telemetry.map((t) => t.cpu)}
              maxVal={100}
              strokeColor="#60A5FA"
              icon={<Cpu className="h-4 w-4 text-[#60A5FA]" />}
            />
            <SparklineCard
              title="Memory Allocation"
              valueLabel={`${latestTelemetry?.memory ?? 0}%`}
              subLabel={`${(((latestTelemetry?.memory ?? 50) / 100) * hardwareSpec.totalMemGB).toFixed(1)} GB / ${hardwareSpec.totalMemGB.toFixed(1)} GB RAM`}
              values={telemetry.map((t) => t.memory)}
              maxVal={100}
              strokeColor="#A78BFA"
              icon={<MemoryStick className="h-4 w-4 text-[#A78BFA]" />}
            />
            <SparklineCard
              title="Disk I/O Throughput"
              valueLabel={`${(latestTelemetry?.diskMBs ?? 0).toFixed(1)} MB/s`}
              subLabel="NVMe Drive C:\ · Active read/write"
              values={telemetry.map((t) => t.diskMBs)}
              maxVal={100}
              strokeColor="#FBBF24"
              icon={<HardDrive className="h-4 w-4 text-[#FBBF24]" />}
            />
            <SparklineCard
              title="Network Activity"
              valueLabel={`${(latestTelemetry?.networkMbps ?? 0).toFixed(1)} Mbps`}
              subLabel="Wi-Fi 6E AX211 · 5 GHz link"
              values={telemetry.map((t) => t.networkMbps)}
              maxVal={140}
              strokeColor="#34D399"
              icon={<Network className="h-4 w-4 text-[#34D399]" />}
            />
          </div>

          {/* Active Processes Table */}
          <div className="overflow-x-auto rounded-lg border border-white/15 bg-[#191A1E]">
            <div className="border-b border-white/10 px-4 py-3">
              <h3 className="font-display text-sm font-semibold text-white">
                Top Active Processes
              </h3>
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/10 text-xs font-medium text-[#8B93A1]">
                  <th className="px-4 py-2.5">Process</th>
                  <th className="px-4 py-2.5 text-right">CPU</th>
                  <th className="px-4 py-2.5 text-right">Memory</th>
                  <th className="px-4 py-2.5 text-right">Disk</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.08] text-sm">
                {processes.map((proc) => (
                  <tr
                    key={proc.id}
                    className="transition-colors hover:bg-white/[0.025]"
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-white">{proc.name}</div>
                      <div className="text-xs text-[#8B93A1]">{proc.category}</div>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-[#CBD5E1] tabular-nums">
                      {proc.cpuPercent.toFixed(1)}%
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-[#CBD5E1] tabular-nums">
                      {proc.memoryMB} MB
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-[#CBD5E1] tabular-nums">
                      {proc.diskMBs.toFixed(1)} MB/s
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {proc.canEndTask ? (
                        <button
                          type="button"
                          onClick={() => onEndProcess(proc.id)}
                          className="cursor-pointer inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium text-[#F87171] transition-colors hover:bg-[#F87171]/15"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          End task
                        </button>
                      ) : (
                        <span className="text-xs text-[#6B7280]">
                          Protected OS
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
